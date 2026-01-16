/**
 * 飞书 Webhook 路由
 * 处理飞书事件订阅的 HTTP 回调
 */

import { Router, Request, Response } from 'express';
import {
  createModuleLogger,
  verifySignature,
  verifyTimestamp,
  verifyToken,
  decryptMessage,
} from '../utils';
import { feishuConfig } from '../config';
import { normalizeWebhookMessage, shouldProcessMessage } from '../adapters';
import { getMessageHandler } from '../handlers';
import type { FeishuWebhookEvent, FeishuChallengeRequest } from '../types';

const logger = createModuleLogger('WebhookRoute');
const router = Router();

/**
 * 飞书 Webhook 端点
 * 
 * 处理：
 * 1. URL 验证（challenge）
 * 2. 事件回调
 */
router.post('/webhook', (req: Request, res: Response): void => {
  const startTime = Date.now();

  try {
    // 获取请求头信息
    const timestamp = req.headers['x-lark-request-timestamp'] as string;
    const nonce = req.headers['x-lark-request-nonce'] as string;
    const signature = req.headers['x-lark-signature'] as string;

    // 获取原始请求体（用于签名验证）
    const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body);

    logger.debug('Received webhook request', {
      timestamp,
      hasSignature: !!signature,
      bodySize: rawBody.length,
    });

    // 1. 签名验证（如果配置了加密密钥）
    if (feishuConfig.encryptKey && signature) {
      if (!verifySignature(timestamp, nonce, rawBody, signature)) {
        logger.warn('Signature verification failed');
        res.status(401).json({ error: 'Invalid signature' });
        return;
      }

      if (!verifyTimestamp(timestamp)) {
        logger.warn('Timestamp verification failed');
        res.status(401).json({ error: 'Invalid timestamp' });
        return;
      }
    }

    // 2. 处理加密消息
    let eventData = req.body;
    if (req.body.encrypt) {
      logger.debug('Decrypting message');
      const decrypted = decryptMessage(req.body.encrypt);
      eventData = JSON.parse(decrypted);
    }

    // 3. 处理 URL 验证（challenge）
    if (eventData.type === 'url_verification') {
      const challengeReq = eventData as FeishuChallengeRequest;

      if (!verifyToken(challengeReq.token)) {
        logger.warn('Challenge token verification failed');
        res.status(401).json({ error: 'Invalid token' });
        return;
      }

      logger.info('Challenge verified successfully');
      res.json({ challenge: challengeReq.challenge });
      return;
    }

    // 4. Token 验证
    if (eventData.header?.token && !verifyToken(eventData.header.token)) {
      logger.warn('Event token verification failed');
      res.status(401).json({ error: 'Invalid token' });
      return;
    }

    // 5. 处理消息事件
    const webhookEvent = eventData as FeishuWebhookEvent;

    // 检查事件类型
    if (webhookEvent.header?.event_type !== 'im.message.receive_v1') {
      logger.debug('Ignoring non-message event', {
        eventType: webhookEvent.header?.event_type,
      });
      // 返回成功，避免飞书重试
      res.json({ success: true });
      return;
    }

    // 6. 标准化消息
    const message = normalizeWebhookMessage(webhookEvent);

    if (!message) {
      logger.debug('Message normalization returned null');
      res.json({ success: true });
      return;
    }

    // 7. 检查是否需要处理
    if (!shouldProcessMessage(message)) {
      logger.debug('Message does not require processing', {
        chatType: message.chatType,
        isMentioned: message.isMentioned,
      });
      res.json({ success: true });
      return;
    }

    // 8. 立即返回响应，避免飞书超时重试
    // 飞书要求在 3 秒内返回响应
    res.json({ success: true });

    // 9. 异步处理消息
    const handler = getMessageHandler();
    handler.handle(message).then((result) => {
      const duration = Date.now() - startTime;
      if (result.success) {
        logger.info('Webhook message processed', {
          eventId: message.eventId,
          duration,
        });
      } else {
        logger.warn('Webhook message processing failed', {
          eventId: message.eventId,
          error: result.error,
          duration,
        });
      }
    }).catch((error) => {
      logger.error('Webhook message handler error', {
        eventId: message.eventId,
        error,
      });
    });

  } catch (error) {
    logger.error('Webhook route error', { error });

    // 返回 200，避免飞书重试
    // 错误处理应该在内部完成
    res.json({ success: true, error: 'Internal error' });
  }
});

/**
 * 健康检查端点
 */
router.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    mode: {
      webhook: true,
    },
  });
});

export default router;
