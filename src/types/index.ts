/**
 * 类型定义模块
 * 定义项目中使用的所有类型
 */

/**
 * 消息来源类型
 */
export type MessageSource = 'webhook' | 'long_connection';

/**
 * 聊天类型
 */
export type ChatType = 'p2p' | 'group';

/**
 * 标准化消息 DTO
 * 无论来自 Webhook 还是长连接，都统一为此格式
 */
export interface StandardMessage {
  /** 事件唯一 ID，用于幂等去重 */
  eventId: string;
  /** 消息 ID */
  messageId: string;
  /** 消息来源 */
  source: MessageSource;
  /** 聊天类型：私聊 or 群聊 */
  chatType: ChatType;
  /** 聊天 ID（私聊为 user_id，群聊为 chat_id） */
  chatId: string;
  /** 发送者信息 */
  sender: {
    /** 发送者 ID */
    senderId: string;
    /** 发送者类型 */
    senderType: string;
    /** 租户 Key */
    tenantKey?: string;
  };
  /** 消息内容（纯文本） */
  content: string;
  /** 原始消息内容（JSON） */
  rawContent?: string;
  /** 消息创建时间戳（毫秒） */
  createTime: number;
  /** 是否为 @机器人的消息 */
  isMentioned: boolean;
  /** @机器人的文本（如果有） */
  mentionText?: string;
  /** 原始事件数据（用于调试） */
  rawEvent?: unknown;
}

/**
 * 飞书 Webhook 事件头
 */
export interface FeishuEventHeader {
  event_id: string;
  event_type: string;
  create_time: string;
  token: string;
  app_id: string;
  tenant_key: string;
}

/**
 * 飞书消息内容
 */
export interface FeishuMessageContent {
  text: string;
}

/**
 * 飞书消息事件体
 */
export interface FeishuMessageEvent {
  sender: {
    sender_id: {
      open_id: string;
      user_id?: string;
      union_id?: string;
    };
    sender_type: string;
    tenant_key: string;
  };
  message: {
    message_id: string;
    root_id?: string;
    parent_id?: string;
    create_time: string;
    chat_id: string;
    chat_type: string;
    message_type: string;
    content: string;
    mentions?: Array<{
      key: string;
      id: {
        open_id: string;
        user_id?: string;
        union_id?: string;
      };
      name: string;
      tenant_key: string;
    }>;
  };
}

/**
 * 飞书 Webhook 事件（v2.0 格式）
 */
export interface FeishuWebhookEvent {
  schema: string;
  header: FeishuEventHeader;
  event: FeishuMessageEvent;
}

/**
 * 飞书 Challenge 请求（用于验证 URL）
 */
export interface FeishuChallengeRequest {
  challenge: string;
  token: string;
  type: 'url_verification';
}

/**
 * 消息处理结果
 */
export interface MessageProcessResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * OpenAI 对话消息
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * 对话上下文
 */
export interface ConversationContext {
  /** 会话 ID */
  conversationId: string;
  /** 历史消息 */
  messages: ChatMessage[];
  /** 最后更新时间 */
  lastUpdated: number;
}

/**
 * 流式响应回调
 */
export type StreamCallback = (chunk: string, done: boolean) => Promise<void>;

/**
 * LLM 服务接口
 */
export interface LLMService {
  /**
   * 发送消息并获取流式响应
   */
  chat(
    messages: ChatMessage[],
    onChunk: StreamCallback
  ): Promise<string>;

  /**
   * 发送消息并获取完整响应
   */
  chatComplete(messages: ChatMessage[]): Promise<string>;
}

/**
 * 消息处理器接口
 */
export interface MessageHandler {
  /**
   * 处理标准化消息
   */
  handle(message: StandardMessage): Promise<MessageProcessResult>;
}

/**
 * 消息发送器接口
 */
export interface MessageSender {
  /**
   * 发送文本消息
   */
  sendText(chatId: string, text: string, messageId?: string): Promise<string>;

  /**
   * 更新消息（用于流式更新）
   * @returns 是否更新成功（文本消息可能不支持更新）
   */
  updateText(messageId: string, text: string): Promise<boolean>;

  /**
   * 回复消息
   */
  replyText(messageId: string, text: string): Promise<string>;
}
