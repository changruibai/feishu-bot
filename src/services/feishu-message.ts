/**
 * 飞书消息服务
 * 封装飞书消息发送、更新、回复等操作
 */

import * as lark from '@larksuiteoapi/node-sdk';
import { createModuleLogger, retry, truncateText } from '../utils';
import { feishuConfig, messageConfig } from '../config';
import type { MessageSender } from '../types';

const logger = createModuleLogger('FeishuMessage');

/**
 * 飞书消息服务类
 */
export class FeishuMessageService implements MessageSender {
  private client: lark.Client;

  constructor() {
    this.client = new lark.Client({
      appId: feishuConfig.appId,
      appSecret: feishuConfig.appSecret,
      disableTokenCache: false,
    });

    logger.info('Feishu message service initialized');
  }

  /**
   * 构建文本消息内容
   */
  private buildTextContent(text: string): string {
    // 截断超长消息
    const truncated = truncateText(text, messageConfig.maxMessageLength);
    return JSON.stringify({ text: truncated });
  }

  /**
   * 构建卡片消息内容
   * 使用 markdown 元素显示文本内容，支持流式更新
   */
  private buildCardContent(text: string, showCursor: boolean = false): string {
    // 截断超长消息
    const truncated = truncateText(text, messageConfig.maxMessageLength);
    const displayText = showCursor ? truncated + ' ▌' : truncated;
    
    // 构建卡片 JSON
    const card = {
      config: {
        enable_forward: false,
        update_multi: false,
        wide_screen_mode: true,
      },
      elements: [
        {
          tag: 'markdown',
          content: displayText,
        },
      ],
    };

    return JSON.stringify(card);
  }

  /**
   * 发送文本消息
   * 
   * @param receiveId 接收者 ID（chat_id 或 open_id）
   * @param text 消息文本
   * @param receiveIdType 接收者类型，默认 chat_id
   * @returns 发送的消息 ID
   */
  async sendText(
    receiveId: string,
    text: string,
    receiveIdType: 'chat_id' | 'open_id' | 'user_id' = 'chat_id'
  ): Promise<string> {
    logger.debug('Sending text message', {
      receiveId,
      receiveIdType,
      textLength: text.length,
    });

    try {
      const response = await retry(
        async () => {
          return this.client.im.message.create({
            params: {
              receive_id_type: receiveIdType,
            },
            data: {
              receive_id: receiveId,
              msg_type: 'text',
              content: this.buildTextContent(text),
            },
          });
        },
        {
          maxRetries: 3,
          delay: 500,
          onRetry: (err, attempt) => {
            logger.warn(`Send message failed, retrying (${attempt}/3)`, {
              error: err.message,
            });
          },
        }
      );

      const messageId = response.data?.message_id;
      if (!messageId) {
        throw new Error('No message_id in response');
      }

      logger.info('Text message sent', { messageId, receiveId });
      return messageId;
    } catch (error) {
      logger.error('Failed to send text message', {
        error,
        receiveId,
      });
      throw error;
    }
  }

  /**
   * 更新消息内容（Patch）
   * 注意：飞书只支持更新机器人自己发送的消息，且可能只支持卡片消息
   * 如果更新失败，会静默失败（不抛出异常），因为文本消息可能不支持更新
   * 
   * @param messageId 消息 ID
   * @param text 新的消息文本
   * @returns 是否更新成功
   */
  async updateText(messageId: string, text: string): Promise<boolean> {
    logger.debug('Updating message', {
      messageId,
      textLength: text.length,
    });

    try {
      await retry(
        async () => {
          return this.client.im.message.patch({
            path: {
              message_id: messageId,
            },
            data: {
              content: this.buildTextContent(text),
            },
          });
        },
        {
          maxRetries: 1, // 减少重试次数，因为文本消息可能不支持更新
          delay: 300,
        }
      );

      logger.debug('Message updated', { messageId });
      return true;
    } catch (error: any) {
      // 如果是"不是卡片"的错误，说明文本消息不支持更新，这是正常的
      const errorMsg = error?.response?.data?.msg || error?.message || '';
      if (errorMsg.includes('NOT a card') || errorMsg.includes('not a card')) {
        logger.debug('Text message update not supported (only cards can be updated), ignoring', {
          messageId,
        });
        return false;
      }

      logger.warn('Failed to update message', {
        error: errorMsg,
        messageId,
      });
      return false;
    }
  }

  /**
   * 回复消息
   * 
   * @param messageId 要回复的消息 ID
   * @param text 回复文本
   * @returns 回复消息的 ID
   */
  async replyText(messageId: string, text: string): Promise<string> {
    logger.debug('Replying to message', {
      messageId,
      textLength: text.length,
    });

    try {
      const response = await retry(
        async () => {
          return this.client.im.message.reply({
            path: {
              message_id: messageId,
            },
            data: {
              msg_type: 'text',
              content: this.buildTextContent(text),
            },
          });
        },
        {
          maxRetries: 3,
          delay: 500,
        }
      );

      const replyMessageId = response.data?.message_id;
      if (!replyMessageId) {
        throw new Error('No message_id in response');
      }

      logger.info('Message replied', {
        originalMessageId: messageId,
        replyMessageId,
      });

      return replyMessageId;
    } catch (error) {
      logger.error('Failed to reply message', {
        error,
        messageId,
      });
      throw error;
    }
  }

  /**
   * 发送卡片消息（支持流式更新）
   * 
   * @param receiveId 接收者 ID（chat_id 或 open_id）
   * @param text 消息文本
   * @param receiveIdType 接收者类型，默认 chat_id
   * @param showCursor 是否显示光标（用于流式输出）
   * @returns 发送的消息 ID
   */
  async sendCard(
    receiveId: string,
    text: string,
    receiveIdType: 'chat_id' | 'open_id' | 'user_id' = 'chat_id',
    showCursor: boolean = false
  ): Promise<string> {
    logger.debug('Sending card message', {
      receiveId,
      receiveIdType,
      textLength: text.length,
      showCursor,
    });

    try {
      const response = await retry(
        async () => {
          return this.client.im.message.create({
            params: {
              receive_id_type: receiveIdType,
            },
            data: {
              receive_id: receiveId,
              msg_type: 'interactive',
              content: this.buildCardContent(text, showCursor),
            },
          });
        },
        {
          maxRetries: 3,
          delay: 500,
          onRetry: (err, attempt) => {
            logger.warn(`Send card message failed, retrying (${attempt}/3)`, {
              error: err.message,
            });
          },
        }
      );

      const messageId = response.data?.message_id;
      if (!messageId) {
        throw new Error('No message_id in response');
      }

      logger.info('Card message sent', { messageId, receiveId });
      return messageId;
    } catch (error) {
      logger.error('Failed to send card message', {
        error,
        receiveId,
      });
      throw error;
    }
  }

  /**
   * 更新卡片消息内容（支持流式更新）
   * 
   * @param messageId 消息 ID
   * @param text 新的消息文本
   * @param showCursor 是否显示光标（用于流式输出）
   * @returns 是否更新成功
   */
  async updateCard(
    messageId: string,
    text: string,
    showCursor: boolean = false
  ): Promise<boolean> {
    logger.debug('Updating card message', {
      messageId,
      textLength: text.length,
      showCursor,
    });

    try {
      await retry(
        async () => {
          return this.client.im.message.patch({
            path: {
              message_id: messageId,
            },
            data: {
              content: this.buildCardContent(text, showCursor),
            },
          });
        },
        {
          maxRetries: 1, // 减少重试次数，快速失败以保持流畅性
          delay: 100, // 减少重试延迟，加快响应
          onRetry: (err, attempt) => {
            logger.warn(`Update card message failed, retrying (${attempt}/1)`, {
              error: err.message,
            });
          },
        }
      );

      logger.debug('Card message updated', { messageId });
      return true;
    } catch (error: any) {
      const errorMsg = error?.response?.data?.msg || error?.message || '';
      logger.warn('Failed to update card message', {
        error: errorMsg,
        messageId,
      });
      return false;
    }
  }

  /**
   * 发送带有"正在思考"状态的消息
   * 优先使用卡片消息以支持流式更新
   * 
   * @param receiveId 接收者 ID
   * @param useCard 是否使用卡片消息（默认 true，支持流式更新）
   * @returns 消息 ID
   */
  async sendThinking(receiveId: string, useCard: boolean = true): Promise<string> {
    if (useCard) {
      return this.sendCard(receiveId, '🤔 正在思考中...', 'chat_id', false);
    }
    return this.sendText(receiveId, '🤔 正在思考中...');
  }

  /**
   * 发送错误消息
   * 
   * @param receiveId 接收者 ID
   * @param errorMessage 错误信息
   */
  async sendError(receiveId: string, errorMessage: string): Promise<string> {
    return this.sendText(receiveId, `❌ 抱歉，处理您的消息时出现了问题：\n\n${errorMessage}`);
  }

  /**
   * 获取飞书客户端实例
   */
  getClient(): lark.Client {
    return this.client;
  }
}

/**
 * 创建飞书消息服务单例
 */
let instance: FeishuMessageService | null = null;

export function getFeishuMessageService(): FeishuMessageService {
  if (!instance) {
    instance = new FeishuMessageService();
  }
  return instance;
}

export default FeishuMessageService;
