/**
 * 事件去重器
 * 基于内存的简单去重实现，生产环境建议使用 Redis
 */

import { createModuleLogger } from './logger';
import { messageConfig } from '../config';

const logger = createModuleLogger('Deduplicator');

/**
 * 去重缓存项
 */
interface CacheItem {
  timestamp: number;
  processed: boolean;
}

/**
 * 事件去重器类
 * 用于防止飞书重复推送事件导致的重复处理
 */
export class EventDeduplicator {
  private cache: Map<string, CacheItem> = new Map();
  private readonly ttlMs: number;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(ttlSeconds: number = messageConfig.eventDeduplicateTTL) {
    this.ttlMs = ttlSeconds * 1000;
    this.startCleanupTimer();
  }

  /**
   * 检查事件是否已处理
   * @param eventId 事件 ID
   * @returns true 表示是重复事件，应该跳过
   */
  isDuplicate(eventId: string): boolean {
    const item = this.cache.get(eventId);
    if (item) {
      logger.debug(`Duplicate event detected: ${eventId}`);
      return true;
    }
    return false;
  }

  /**
   * 标记事件为正在处理
   * @param eventId 事件 ID
   * @returns true 表示成功获取锁，false 表示已被其他处理
   */
  tryAcquire(eventId: string): boolean {
    if (this.isDuplicate(eventId)) {
      return false;
    }

    this.cache.set(eventId, {
      timestamp: Date.now(),
      processed: false,
    });
    
    logger.debug(`Event acquired: ${eventId}`);
    return true;
  }

  /**
   * 标记事件处理完成
   * @param eventId 事件 ID
   */
  markProcessed(eventId: string): void {
    const item = this.cache.get(eventId);
    if (item) {
      item.processed = true;
      logger.debug(`Event marked as processed: ${eventId}`);
    }
  }

  /**
   * 释放事件锁（处理失败时调用，允许重试）
   * @param eventId 事件 ID
   */
  release(eventId: string): void {
    this.cache.delete(eventId);
    logger.debug(`Event released: ${eventId}`);
  }

  /**
   * 启动定期清理过期缓存
   */
  private startCleanupTimer(): void {
    // 每分钟清理一次过期缓存
    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, 60 * 1000);

    // 防止定时器阻止进程退出
    this.cleanupTimer.unref();
  }

  /**
   * 清理过期的缓存项
   */
  private cleanup(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [eventId, item] of this.cache.entries()) {
      if (now - item.timestamp > this.ttlMs) {
        this.cache.delete(eventId);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      logger.debug(`Cleaned ${cleaned} expired events, remaining: ${this.cache.size}`);
    }
  }

  /**
   * 获取当前缓存大小
   */
  get size(): number {
    return this.cache.size;
  }

  /**
   * 停止去重器（用于优雅关闭）
   */
  stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.cache.clear();
  }
}

/**
 * 全局去重器实例
 */
export const eventDeduplicator = new EventDeduplicator();

export default eventDeduplicator;
