/**
 * 飞书长连接适配器
 * 使用官方 SDK 的 WSClient 建立长连接，监听事件
 */

import * as lark from '@larksuiteoapi/node-sdk';
import { createModuleLogger } from '../utils';
import { feishuConfig } from '../config';
import { normalizeLongConnectionMessage, shouldProcessMessage } from './message-normalizer';
import type { StandardMessage, MessageHandler } from '../types';

const logger = createModuleLogger('LongConnection');

/**
 * 长连接消息事件数据结构
 * 兼容飞书 SDK 的事件类型
 */
interface LongConnectionEventData {
  event_id?: string;
  token?: string;
  create_time?: string;
  event_type?: string;
  tenant_key?: string;
  ts?: string;
  sender?: {
    sender_id?: {
      union_id?: string;
      user_id?: string;
      open_id?: string;
    };
    sender_type?: string;
    tenant_key?: string;
  };
  message?: {
    message_id?: string;
    root_id?: string;
    parent_id?: string;
    create_time?: string;
    update_time?: string;
    chat_id?: string;
    chat_type?: string;
    message_type?: string;
    content?: string;
    mentions?: Array<{
      key?: string;
      id?: {
        union_id?: string;
        user_id?: string;
        open_id?: string;
      };
      name?: string;
      tenant_key?: string;
    }>;
  };
}

/**
 * 长连接适配器类
 */
export class LongConnectionAdapter {
  private client: lark.Client;
  private wsClient: lark.WSClient | null = null;
  private messageHandler: MessageHandler | null = null;
  private isRunning = false;

  constructor() {
    // 创建飞书客户端
    this.client = new lark.Client({
      appId: feishuConfig.appId,
      appSecret: feishuConfig.appSecret,
      disableTokenCache: false,
    });
  }

  /**
   * 设置消息处理器
   */
  setMessageHandler(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  /**
   * 启动长连接
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      logger.warn('Long connection is already running');
      return;
    }

    if (!this.messageHandler) {
      throw new Error('Message handler not set');
    }

    logger.info('Starting long connection...');

    try {
      // 创建 WebSocket 客户端
      this.wsClient = new lark.WSClient({
        appId: feishuConfig.appId,
        appSecret: feishuConfig.appSecret,
      });

      // 启动连接，传入事件分发器
      await this.wsClient.start({
        eventDispatcher: this.createEventDispatcher(),
      });
      this.isRunning = true;

      logger.info('Long connection started successfully');
    } catch (error) {
      logger.error('Failed to start long connection', { error });
      throw error;
    }
  }

  /**
   * 创建事件分发器
   */
  private createEventDispatcher(): lark.EventDispatcher {
    const dispatcher = new lark.EventDispatcher({
      verificationToken: feishuConfig.verificationToken,
      encryptKey: feishuConfig.encryptKey || undefined,
    });

    // 注册消息接收事件
    dispatcher.register({
      'im.message.receive_v1': this.handleMessageEvent.bind(this),
    });

    return dispatcher;
  }

  /**
   * 处理消息事件
   */
  private async handleMessageEvent(data: LongConnectionEventData): Promise<void> {
    const eventId = data.event_id || `lc-${Date.now()}`;

    logger.debug('Received message event via long connection', { eventId });

    try {
      // 标准化消息
      const message = normalizeLongConnectionMessage(eventId, data as unknown as Record<string, unknown>);

      if (!message) {
        logger.debug('Message normalization returned null, skipping');
        return;
      }

      // 检查是否需要处理
      if (!shouldProcessMessage(message)) {
        logger.debug('Message does not require processing', {
          chatType: message.chatType,
          isMentioned: message.isMentioned,
        });
        return;
      }

      // 调用消息处理器
      await this.processMessage(message);
    } catch (error) {
      logger.error('Error handling message event', { error, eventId });
    }
  }

  /**
   * 处理标准化消息
   */
  private async processMessage(message: StandardMessage): Promise<void> {
    if (!this.messageHandler) {
      logger.error('Message handler not set');
      return;
    }

    try {
      const result = await this.messageHandler.handle(message);
      
      if (result.success) {
        logger.info('Message processed successfully', {
          eventId: message.eventId,
          replyMessageId: result.messageId,
        });
      } else {
        logger.warn('Message processing failed', {
          eventId: message.eventId,
          error: result.error,
        });
      }
    } catch (error) {
      logger.error('Message handler threw error', {
        eventId: message.eventId,
        error,
      });
    }
  }

  /**
   * 停止长连接
   */
  async stop(): Promise<void> {
    if (!this.isRunning) {
      return;
    }

    logger.info('Stopping long connection...');

    try {
      // 官方 SDK 暂无显式关闭方法，设置标志位
      this.isRunning = false;
      this.wsClient = null;
      
      logger.info('Long connection stopped');
    } catch (error) {
      logger.error('Error stopping long connection', { error });
    }
  }

  /**
   * 获取飞书客户端实例
   */
  getClient(): lark.Client {
    return this.client;
  }

  /**
   * 检查是否正在运行
   */
  get running(): boolean {
    return this.isRunning;
  }
}

/**
 * 创建长连接适配器单例
 */
let instance: LongConnectionAdapter | null = null;

export function getLongConnectionAdapter(): LongConnectionAdapter {
  if (!instance) {
    instance = new LongConnectionAdapter();
  }
  return instance;
}

export default LongConnectionAdapter;
