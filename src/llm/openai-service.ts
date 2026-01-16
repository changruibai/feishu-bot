/**
 * OpenAI LLM 服务
 * 封装 OpenAI API 调用，支持流式响应
 */

import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createModuleLogger, retry } from '../utils';
import { openaiConfig, systemPrompt } from '../config';
import type { ChatMessage, StreamCallback, LLMService } from '../types';

const logger = createModuleLogger('OpenAI');

/**
 * OpenAI 服务类
 */
export class OpenAIService implements LLMService {
  private client: OpenAI;
  private model: string;
  private maxTokens: number;

  constructor() {
    this.client = new OpenAI({
      apiKey: openaiConfig.apiKey,
      baseURL: openaiConfig.baseURL,
      timeout: openaiConfig.timeout,
    });
    this.model = openaiConfig.model;
    this.maxTokens = openaiConfig.maxTokens;

    logger.info('OpenAI service initialized', {
      model: this.model,
      baseURL: openaiConfig.baseURL,
    });
  }

  /**
   * 将内部消息格式转换为 OpenAI 格式
   */
  private toOpenAIMessages(messages: ChatMessage[]): ChatCompletionMessageParam[] {
    return messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));
  }

  /**
   * 构建完整的消息列表（包含系统提示）
   */
  private buildMessages(userMessages: ChatMessage[]): ChatCompletionMessageParam[] {
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...this.toOpenAIMessages(userMessages),
    ];
    return messages;
  }

  /**
   * 发送消息并获取流式响应
   * 
   * @param messages 消息列表
   * @param onChunk 流式响应回调
   * @returns 完整的响应内容
   */
  async chat(messages: ChatMessage[], onChunk: StreamCallback): Promise<string> {
    const startTime = Date.now();
    let fullContent = '';

    logger.debug('Starting streaming chat', {
      messageCount: messages.length,
      lastMessage: messages[messages.length - 1]?.content.slice(0, 50),
    });

    try {
      const response = await this.client.responses.stream({
        model: this.model,
        input: messages.map((msg) => ({
          role: msg.role,
          content: msg.content,
        })),
      });

      for await (const event of response) {
        if (event.type === 'response.output_text.delta') {
          fullContent += event.delta;
          await onChunk(event.delta, false);
        }
      }
      // 处理流式响应

      // 发送完成信号
      await onChunk('', true);

      const duration = Date.now() - startTime;
      logger.info('Streaming chat completed', {
        duration,
        contentLength: fullContent.length,
      });

      return fullContent;
    } catch (error) {
      const duration = Date.now() - startTime;
      logger.error('Streaming chat failed', {
        error,
        duration,
        model: this.model,
      });

      // 处理特定错误
      if (error instanceof OpenAI.APIError) {
        if (error.status === 429) {
          throw new Error('OpenAI API 请求过于频繁，请稍后重试');
        }
        if (error.status === 503) {
          throw new Error('OpenAI 服务暂时不可用，请稍后重试');
        }
        throw new Error(`OpenAI API 错误: ${error.message}`);
      }

      throw error;
    }
  }

  /**
   * 发送消息并获取完整响应（非流式）
   * 
   * @param messages 消息列表
   * @returns 完整的响应内容
   */
  async chatComplete(messages: ChatMessage[]): Promise<string> {
    const startTime = Date.now();

    logger.debug('Starting complete chat', {
      messageCount: messages.length,
    });

    try {
      const response = await retry(
        async () => {
          return this.client.chat.completions.create({
            model: this.model,
            messages: this.buildMessages(messages),
            max_tokens: this.maxTokens,
            temperature: 0.7,
          });
        },
        {
          maxRetries: 3,
          delay: 1000,
          onRetry: (err, attempt) => {
            logger.warn(`Chat request failed, retrying (${attempt}/3)`, {
              error: err.message,
            });
          },
        }
      );

      const content = response.choices[0]?.message?.content || '';
      const duration = Date.now() - startTime;

      logger.info('Complete chat finished', {
        duration,
        contentLength: content.length,
        usage: response.usage,
      });

      return content;
    } catch (error) {
      const duration = Date.now() - startTime;
      logger.error('Complete chat failed', {
        error,
        duration,
      });

      throw error;
    }
  }

  /**
   * 流式聊天并缓冲输出
   * 将流式响应按时间间隔缓冲，减少消息更新频率
   * 
   * @param messages 消息列表
   * @param onBuffer 缓冲回调，接收累积的内容
   * @param bufferInterval 缓冲间隔（毫秒）
   * @returns 完整响应
   */
  async chatWithBuffer(
    messages: ChatMessage[],
    onBuffer: (content: string, done: boolean) => Promise<void>,
    bufferInterval: number = 500
  ): Promise<string> {
    let fullContent = '';
    let lastSentContent = '';
    let lastSentTime = Date.now();
    let bufferTimer: NodeJS.Timeout | null = null;

    const flushBuffer = async (done: boolean) => {
      if (fullContent !== lastSentContent || done) {
        await onBuffer(fullContent, done);
        lastSentContent = fullContent;
        lastSentTime = Date.now();
      }
    };

    try {
      await this.chat(messages, async (chunk, done) => {
        fullContent += chunk;

        if (done) {
          // 完成时立即发送
          if (bufferTimer) {
            clearTimeout(bufferTimer);
          }
          await flushBuffer(true);
        } else {
          const now = Date.now();
          if (now - lastSentTime >= bufferInterval) {
            // 超过间隔，立即发送
            if (bufferTimer) {
              clearTimeout(bufferTimer);
              bufferTimer = null;
            }
            await flushBuffer(false);
          } else if (!bufferTimer) {
            // 设置延迟发送
            bufferTimer = setTimeout(async () => {
              bufferTimer = null;
              await flushBuffer(false);
            }, bufferInterval - (now - lastSentTime));
          }
        }
      });

      return fullContent;
    } catch (error) {
      if (bufferTimer) {
        clearTimeout(bufferTimer);
      }
      throw error;
    }
  }
}

/**
 * 创建 OpenAI 服务单例
 */
let instance: OpenAIService | null = null;

export function getOpenAIService(): OpenAIService {
  if (!instance) {
    instance = new OpenAIService();
  }
  return instance;
}

export default OpenAIService;
