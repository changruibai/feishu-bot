/**
 * 飞书签名校验工具
 * 用于验证 Webhook 请求的真实性
 */

import crypto from 'crypto';
import { createModuleLogger } from './logger';
import { feishuConfig } from '../config';

const logger = createModuleLogger('Signature');

/**
 * 验证飞书 Webhook 请求签名
 * 
 * 飞书签名算法：
 * signature = sha256(timestamp + nonce + encrypt_key + body)
 * 
 * @param timestamp 请求头中的时间戳
 * @param nonce 请求头中的随机数
 * @param body 请求体原始字符串
 * @param signature 请求头中的签名
 * @returns 签名是否有效
 */
export function verifySignature(
  timestamp: string,
  nonce: string,
  body: string,
  signature: string
): boolean {
  // 如果没有配置加密密钥，跳过签名校验
  if (!feishuConfig.encryptKey) {
    logger.debug('Encrypt key not configured, skipping signature verification');
    return true;
  }

  try {
    const content = timestamp + nonce + feishuConfig.encryptKey + body;
    const calculatedSignature = crypto
      .createHash('sha256')
      .update(content)
      .digest('hex');

    const isValid = calculatedSignature === signature;
    
    if (!isValid) {
      logger.warn('Signature verification failed', {
        expected: calculatedSignature,
        received: signature,
      });
    }

    return isValid;
  } catch (error) {
    logger.error('Signature verification error', { error });
    return false;
  }
}

/**
 * 验证请求时间戳（防重放攻击）
 * 
 * @param timestamp 请求时间戳（秒）
 * @param maxAgeSeconds 最大允许的时间差（秒），默认 5 分钟
 * @returns 时间戳是否有效
 */
export function verifyTimestamp(
  timestamp: string,
  maxAgeSeconds: number = 300
): boolean {
  try {
    const requestTime = parseInt(timestamp, 10) * 1000; // 转换为毫秒
    const now = Date.now();
    const diff = Math.abs(now - requestTime);

    const isValid = diff < maxAgeSeconds * 1000;

    if (!isValid) {
      logger.warn('Timestamp verification failed', {
        requestTime: new Date(requestTime).toISOString(),
        serverTime: new Date(now).toISOString(),
        diffSeconds: diff / 1000,
      });
    }

    return isValid;
  } catch (error) {
    logger.error('Timestamp verification error', { error });
    return false;
  }
}

/**
 * 验证 token（用于 URL 验证和事件校验）
 * 
 * @param token 请求中的 token
 * @returns token 是否有效
 */
export function verifyToken(token: string): boolean {
  const isValid = token === feishuConfig.verificationToken;
  
  if (!isValid) {
    logger.warn('Token verification failed');
  }

  return isValid;
}

/**
 * 解密飞书加密消息
 * 
 * 飞书使用 AES-256-CBC 加密，密钥为 SHA256(encrypt_key)
 * 
 * @param encrypted 加密的消息（Base64）
 * @returns 解密后的消息
 */
export function decryptMessage(encrypted: string): string {
  if (!feishuConfig.encryptKey) {
    throw new Error('Encrypt key not configured');
  }

  try {
    // 计算 AES 密钥：SHA256(encrypt_key)
    const key = crypto
      .createHash('sha256')
      .update(feishuConfig.encryptKey)
      .digest();

    // Base64 解码
    const encryptedBuffer = Buffer.from(encrypted, 'base64');

    // 提取 IV（前 16 字节）
    const iv = encryptedBuffer.subarray(0, 16);
    const encryptedData = encryptedBuffer.subarray(16);

    // 解密
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    let decrypted = decipher.update(encryptedData);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    return decrypted.toString('utf8');
  } catch (error) {
    logger.error('Message decryption failed', { error });
    throw new Error('Failed to decrypt message');
  }
}

export default {
  verifySignature,
  verifyTimestamp,
  verifyToken,
  decryptMessage,
};
