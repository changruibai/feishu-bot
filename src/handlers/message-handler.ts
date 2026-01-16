/**
 * 核心消息处理器
 * 统一处理来自 Webhook 和长连接的消息
 */

import { createModuleLogger, eventDeduplicator, createThrottledUpdater } from '../utils';
import { getOpenAIService } from '../llm';
import { getFeishuMessageService } from '../services/feishu-message';
import type {
  StandardMessage,
  MessageHandler,
  MessageProcessResult,
  ChatMessage,
} from '../types';

const logger = createModuleLogger('MessageHandler');

/**
 * 简单的对话上下文管理（内存实现）
 * 生产环境建议使用 Redis
 */
class ConversationManager {
  private contexts: Map<string, ChatMessage[]> = new Map();
  private readonly maxHistory = 10; // 最多保留的历史消息数

  /**
   * 获取对话上下文
   */
  getContext(chatId: string): ChatMessage[] {
    return this.contexts.get(chatId) || [];
  }

  /**
   * 添加消息到上下文
   */
  addMessage(chatId: string, message: ChatMessage): void {
    const context = this.getContext(chatId);
    context.push(message);

    // 保持历史消息数量限制
    while (context.length > this.maxHistory) {
      context.shift();
    }

    this.contexts.set(chatId, context);
  }

  /**
   * 清除对话上下文
   */
  clearContext(chatId: string): void {
    this.contexts.delete(chatId);
  }
}

/**
 * 核心消息处理器类
 */
export class CoreMessageHandler implements MessageHandler {
  private conversationManager = new ConversationManager();
  private openaiService = getOpenAIService();
  private feishuService = getFeishuMessageService();

  /**
   * 处理标准化消息
   * 这是 Webhook 和长连接的统一入口
   */
  async handle(message: StandardMessage): Promise<MessageProcessResult> {
    const { eventId, chatId, content, source, sender } = message;

    logger.info('Handling message', {
      eventId,
      source,
      chatType: message.chatType,
      senderId: sender.senderId,
      contentPreview: content.slice(0, 50),
    });

    // 1. 幂等检查：尝试获取处理锁
    if (!eventDeduplicator.tryAcquire(eventId)) {
      logger.info('Duplicate message, skipping', { eventId });
      return {
        success: true,
        error: 'Duplicate message',
      };
    }

    try {
      // 2. 检查特殊指令
      const commandResult = await this.handleCommand(message);
      if (commandResult) {
        eventDeduplicator.markProcessed(eventId);
        return commandResult;
      }

      // 3. 发送"正在思考"消息（使用卡片消息以支持流式更新）
      const thinkingMessageId = await this.feishuService.sendThinking(chatId, true);

      // 4. 获取对话上下文并添加用户消息
      const context = this.conversationManager.getContext(chatId);
      context.push({ role: 'user', content });
      logger.info('context', { context });

      // 5. 调用 OpenAI 流式响应（使用节流优化更新频率）
      let replyContent = '';

      logger.info('Before OpenAI chat', {
        eventId,
        contextLength: context.length,
      });

      // 创建节流的卡片更新函数，限制更新频率为每 200ms 最多一次
      // 这样可以大幅减少 API 调用次数，提升渲染速度
      const { throttled: throttledUpdateCard, flush: flushCardUpdate } = createThrottledUpdater(
        async (content: string, showCursor: boolean) => {
          await this.feishuService.updateCard(thinkingMessageId, content, showCursor);
        },
        200 // 200ms 节流间隔，平衡响应速度和 API 调用频率
      );

      try {
        replyContent = await this.openaiService.chat(
          context,
          async (chunk, done) => {
            logger.debug('Received chunk from OpenAI', {
              eventId,
              chunkLength: chunk?.length || 0,
              done,
              currentReplyLength: replyContent.length,
            });
            
            if (done) {
              // 流式结束，确保所有待更新的内容都已刷新
              await flushCardUpdate();
              
              // 更新最终内容并移除光标
              logger.debug('Stream completed', { eventId, finalLength: replyContent.length });
              const updated = await this.feishuService.updateCard(
                thinkingMessageId,
                replyContent,
                false // 移除光标
              );
              
              if (!updated) {
                logger.warn('Card message final update failed, sending text message as fallback', {
                  eventId,
                });
                await this.feishuService.sendText(chatId, replyContent);
              }
            } else if (chunk) {
              replyContent += chunk;
              
              // 使用节流更新卡片内容（显示光标），减少 API 调用频率
              // 不等待更新完成，避免阻塞流式处理，提升整体响应速度
              throttledUpdateCard(replyContent, true).catch((err) => {
                logger.warn('Throttled card update failed', {
                  eventId,
                  error: err instanceof Error ? err.message : String(err),
                });
              });
            }
          }
        );
        
        logger.info('After OpenAI chat', {
          eventId,
          replyLength: replyContent.length,
        });

        // 7. 保存助手回复到上下文
        this.conversationManager.addMessage(chatId, { role: 'assistant', content: replyContent });

        // 8. 标记处理完成
        eventDeduplicator.markProcessed(eventId);

        logger.info('Message handled successfully', {
          eventId,
          messageId: thinkingMessageId,
          replyLength: replyContent.length,
        });

        return {
          success: true,
          messageId: thinkingMessageId,
        };
      } catch (llmError) {
        // OpenAI 调用失败，先刷新所有待更新的内容
        await flushCardUpdate().catch(() => {
          // 忽略刷新错误，继续处理错误消息
        });
        
        // 尝试更新卡片消息为错误消息
        const errorMessage = llmError instanceof Error ? llmError.message : '未知错误';
        logger.error('OpenAI chat failed', {
          eventId,
          error: errorMessage,
          errorStack: llmError instanceof Error ? llmError.stack : undefined,
        });
        
        // 尝试更新卡片消息，如果失败则发送新的错误消息
        const updated = await this.feishuService.updateCard(
          thinkingMessageId,
          `❌ 抱歉，AI 处理出现问题：${errorMessage}`,
          false
        );
        if (!updated) {
          // 更新失败，发送新的错误消息
          try {
            await this.feishuService.sendText(
              chatId,
              `❌ 抱歉，AI 处理出现问题：${errorMessage}`
            );
          } catch (sendError) {
            logger.error('Failed to send error message', {
              eventId,
              error: sendError instanceof Error ? sendError.message : String(sendError),
            });
          }
        }

        throw llmError;
      }
    } catch (error) {
      // 处理失败，释放锁允许重试
      eventDeduplicator.release(eventId);

      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      logger.error('Message handling failed', {
        eventId,
        error: errorMessage,
      });

      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * 处理特殊指令
   * 返回 null 表示不是指令，继续正常处理
   */
  private async handleCommand(
    message: StandardMessage
  ): Promise<MessageProcessResult | null> {
    const { content, chatId } = message;
    const command = content.trim().toLowerCase();

    // /reset 指令：清除对话上下文
    if (command === '/reset' || command === '重置' || command === '清除记忆') {
      this.conversationManager.clearContext(chatId);
      await this.feishuService.sendText(chatId, '✅ 对话上下文已清除，我们可以开始新的话题了！');

      logger.info('Conversation context cleared', { chatId });

      return {
        success: true,
      };
    }

    // /help 指令：显示帮助
    if (command === '/help' || command === '帮助') {
      const helpText = `🤖 **飞书智能助手**

可用指令：
• \`/reset\` 或 \`重置\` - 清除对话上下文
• \`/help\` 或 \`帮助\` - 显示此帮助信息

使用方式：
• 私聊：直接发送消息
• 群聊：@机器人 后发送消息

提示：我会记住最近的对话内容，如果想开始新话题，可以使用 /reset 清除记忆。`;

      await this.feishuService.sendText(chatId, helpText);

      return {
        success: true,
      };
    }

    return null;
  }
}

/**
 * 创建消息处理器单例
 */
let instance: CoreMessageHandler | null = null;

export function getMessageHandler(): CoreMessageHandler {
  if (!instance) {
    instance = new CoreMessageHandler();
  }
  return instance;
}

export default CoreMessageHandler;
