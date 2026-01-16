/**
 * 消息标准化器
 * 将飞书的不同消息格式统一转换为 StandardMessage
 */

import type {
  StandardMessage,
  FeishuWebhookEvent,
  FeishuMessageContent,
  ChatType,
  MessageSource,
} from '../types';
import { createModuleLogger, safeJsonParse, extractMentionContent } from '../utils';
import { feishuConfig } from '../config';

const logger = createModuleLogger('MessageNormalizer');

/**
 * 从 Webhook 事件创建标准消息
 */
export function normalizeWebhookMessage(event: FeishuWebhookEvent): StandardMessage | null {
  try {
    const { header, event: messageEvent } = event;

    // 只处理 text 类型消息
    if (messageEvent.message.message_type !== 'text') {
      logger.debug(`Skipping non-text message: ${messageEvent.message.message_type}`);
      return null;
    }

    // 解析消息内容
    const contentObj = safeJsonParse<FeishuMessageContent>(
      messageEvent.message.content,
      { text: '' }
    );

    if (!contentObj.text) {
      logger.debug('Empty message content');
      return null;
    }

    // 过滤机器人自己发送的消息，避免循环回复
    if (messageEvent.sender.sender_type === 'bot') {
      logger.debug('Ignoring message sent by bot itself', {
        senderType: messageEvent.sender.sender_type,
        senderId: messageEvent.sender.sender_id.open_id,
      });
      return null;
    }

    // 检查是否 @机器人
    const mentions = messageEvent.message.mentions || [];
    
    // 添加调试日志，输出 mentions 的完整信息和 header 中的 app_id
    if (mentions.length > 0 || messageEvent.message.chat_type === 'group') {
      logger.debug('Message mentions check', {
        chatType: messageEvent.message.chat_type,
        mentionsCount: mentions.length,
        mentions: mentions.map(m => ({
          key: m.key,
          open_id: m.id.open_id,
          name: m.name,
          tenant_key: m.tenant_key,
        })),
        headerAppId: header.app_id,
        configAppId: feishuConfig.appId,
      });
    }
    
    // 判断是否 @机器人：使用多种匹配方式
    // 在飞书中，@ 机器人时 mentions 数组会包含机器人的信息
    // 注意：机器人的 open_id 和 app_id 是不同的，不能直接比较
    // 通常可以通过以下方式判断：
    // 1. 检查 mentions 数组是否存在（群聊中 @ 用户时才会有）
    // 2. 对于机器人，可能需要检查特殊的标识或通过 API 获取机器人信息
    // 3. 最简单的方式：如果群聊中有 mentions，且数量 > 0，可能是 @ 了某人
    //    但我们需要判断是否 @ 的是机器人，而不是其他用户
    
    // 如果群聊中没有 mentions，肯定没有 @ 机器人
    let isMentioned = false;
    
    if (mentions.length > 0) {
      // 有 mentions，检查是否 @ 了机器人
      isMentioned = mentions.some((m) => {
      // 方式1: 检查 key 字段（飞书中 key 通常是 open_id 或 user_id）
      // 如果 key 中包含 app_id 的相关信息（虽然不太可能，但保留）
      const keyMatches = m.key && (
        m.key.includes(feishuConfig.appId) ||
        m.key === header.app_id // header 中的 app_id
      );
      
      // 方式2: 检查 open_id 是否等于 header 中的 app_id（虽然通常不同，但保留）
      const openIdMatches = m.id.open_id === header.app_id || 
                           m.id.open_id === feishuConfig.appId;
      
      // 方式3: 检查 name 是否匹配（可能是机器人的显示名称）
      // 这里需要根据实际机器人的名称来调整
      const nameMatches = m.name && (
        m.name.includes('机器人') || 
        m.name.includes('Bot') ||
        m.name.includes('bot') ||
        m.name.toLowerCase().includes('assistant') ||
        m.name === feishuConfig.appId ||
        m.name === header.app_id
      );
      
      // 方式4: 在群聊中，如果 mentions 数组不为空，通常表示 @ 了某人
      // 但我们需要更精确的判断。暂时：如果有 mentions 且匹配任一条件，则认为 @ 了机器人
      // 注意：这个逻辑可能需要根据实际情况调整
      
        return keyMatches || openIdMatches || nameMatches;
      });
    } else if (messageEvent.message.chat_type === 'group') {
      // 群聊中没有 mentions，肯定没有 @ 机器人
      logger.debug('Group message without mentions, not @ bot');
    }
    
    logger.debug('Mention check result', {
      isMentioned,
      mentionsCount: mentions.length,
      chatType: messageEvent.message.chat_type,
      headerAppId: header.app_id,
      configAppId: feishuConfig.appId,
    });

    // 提取纯文本内容（移除 @xxx）
    const pureContent = extractMentionContent(contentObj.text);

    if (!pureContent) {
      logger.debug('Empty content after removing mentions');
      return null;
    }

    // 构建标准消息
    const standardMessage: StandardMessage = {
      eventId: header.event_id,
      messageId: messageEvent.message.message_id,
      source: 'webhook' as MessageSource,
      chatType: messageEvent.message.chat_type as ChatType,
      chatId: messageEvent.message.chat_id,
      sender: {
        senderId: messageEvent.sender.sender_id.open_id,
        senderType: messageEvent.sender.sender_type,
        tenantKey: messageEvent.sender.tenant_key,
      },
      content: pureContent,
      rawContent: messageEvent.message.content,
      createTime: parseInt(messageEvent.message.create_time, 10),
      isMentioned,
      mentionText: isMentioned ? contentObj.text : undefined,
      rawEvent: event,
    };

    logger.debug('Normalized webhook message', {
      eventId: standardMessage.eventId,
      chatType: standardMessage.chatType,
      contentLength: standardMessage.content.length,
    });

    return standardMessage;
  } catch (error) {
    logger.error('Failed to normalize webhook message', { error });
    return null;
  }
}

/**
 * 长连接事件消息结构（兼容 SDK 类型）
 */
interface LongConnectionMessage {
  message_id?: string;
  chat_id?: string;
  chat_type?: string;
  message_type?: string;
  content?: string;
  mentions?: Array<{
    key?: string;
    id?: { open_id?: string };
    name?: string;
  }>;
  create_time?: string;
}

interface LongConnectionSender {
  sender_id?: { open_id?: string };
  sender_type?: string;
  tenant_key?: string;
}

/**
 * 从长连接事件创建标准消息
 * 长连接的事件格式与 Webhook 略有不同
 */
export function normalizeLongConnectionMessage(
  eventId: string,
  messageEvent: Record<string, unknown>
): StandardMessage | null {
  try {
    // 长连接事件结构
    const message = messageEvent['message'] as LongConnectionMessage | undefined;
    const sender = messageEvent['sender'] as LongConnectionSender | undefined;

    if (!message || !sender) {
      logger.debug('Invalid long connection message structure');
      return null;
    }

    // 验证必需字段
    if (!message.message_id || !message.chat_id || !message.chat_type || !message.content) {
      logger.debug('Missing required message fields');
      return null;
    }

    if (!sender.sender_id?.open_id) {
      logger.debug('Missing sender open_id');
      return null;
    }

    // 只处理 text 类型消息
    if (message.message_type !== 'text') {
      logger.debug(`Skipping non-text message: ${message.message_type}`);
      return null;
    }

    // 解析消息内容
    const contentObj = safeJsonParse<FeishuMessageContent>(
      message.content,
      { text: '' }
    );

    if (!contentObj.text) {
      logger.debug('Empty message content');
      return null;
    }

    // 过滤机器人自己发送的消息，避免循环回复
    if (sender.sender_type === 'bot') {
      logger.debug('Ignoring message sent by bot itself', {
        senderType: sender.sender_type,
        senderId: sender.sender_id?.open_id,
      });
      return null;
    }

    // 检查是否 @机器人
    const mentions = message.mentions || [];
    
    // 添加调试日志，输出 mentions 的完整信息
    if (mentions.length > 0 || message.chat_type === 'group') {
      logger.debug('Long connection message mentions check', {
        chatType: message.chat_type,
        mentionsCount: mentions.length,
        mentions: mentions.map(m => ({
          key: m.key,
          open_id: m.id?.open_id,
          name: m.name,
        })),
        configAppId: feishuConfig.appId,
      });
    }
    
    // 判断是否 @机器人：使用多种匹配方式
    let isMentioned = false;
    
    if (mentions.length > 0) {
      // 有 mentions，检查是否 @ 了机器人
      isMentioned = mentions.some((m) => {
        // 方式1: 检查 key 字段（飞书中 key 通常是 open_id 或 user_id）
        const keyMatches = m.key && (
          m.key.includes(feishuConfig.appId) ||
          m.key === feishuConfig.appId
        );
        
        // 方式2: 检查 open_id 是否等于 app_id（虽然通常不同，但保留）
        const openIdMatches = m.id?.open_id === feishuConfig.appId;
        
        // 方式3: 检查 name 是否匹配（可能是机器人的显示名称）
        const nameMatches = m.name && (
          m.name.includes('机器人') || 
          m.name.includes('Bot') ||
          m.name.includes('bot') ||
          m.name.toLowerCase().includes('assistant') ||
          m.name === feishuConfig.appId
        );
        
        return keyMatches || openIdMatches || nameMatches;
      });
    } else if (message.chat_type === 'group') {
      // 群聊中没有 mentions，肯定没有 @ 机器人
      logger.debug('Long connection group message without mentions, not @ bot');
    }
    
    logger.debug('Long connection mention check result', {
      isMentioned,
      mentionsCount: mentions.length,
      chatType: message.chat_type,
      configAppId: feishuConfig.appId,
    });

    // 提取纯文本内容
    const pureContent = extractMentionContent(contentObj.text);

    if (!pureContent) {
      logger.debug('Empty content after removing mentions');
      return null;
    }

    // 构建标准消息
    const standardMessage: StandardMessage = {
      eventId,
      messageId: message.message_id,
      source: 'long_connection' as MessageSource,
      chatType: message.chat_type as ChatType,
      chatId: message.chat_id,
      sender: {
        senderId: sender.sender_id.open_id,
        senderType: sender.sender_type || 'user',
        tenantKey: sender.tenant_key,
      },
      content: pureContent,
      rawContent: message.content,
      createTime: parseInt(message.create_time || '0', 10),
      isMentioned,
      mentionText: isMentioned ? contentObj.text : undefined,
      rawEvent: messageEvent,
    };

    logger.debug('Normalized long connection message', {
      eventId: standardMessage.eventId,
      chatType: standardMessage.chatType,
      contentLength: standardMessage.content.length,
    });

    return standardMessage;
  } catch (error) {
    logger.error('Failed to normalize long connection message', { error });
    return null;
  }
}

/**
 * 判断是否需要处理该消息
 * 群聊必须 @机器人，私聊直接处理
 */
export function shouldProcessMessage(message: StandardMessage): boolean {
  // 私聊（p2p）始终处理
  if (message.chatType === 'p2p') {
    logger.debug('P2P message, processing', {
      eventId: message.eventId,
      chatType: message.chatType,
    });
    return true;
  }

  // 群聊必须 @机器人
  if (message.chatType === 'group') {
    const shouldProcess = message.isMentioned;
    logger.debug('Group message check', {
      eventId: message.eventId,
      chatType: message.chatType,
      isMentioned: message.isMentioned,
      shouldProcess,
    });
    return shouldProcess;
  }

  logger.debug('Unknown chat type, not processing', {
    eventId: message.eventId,
    chatType: message.chatType,
  });
  return false;
}
