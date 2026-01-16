/**
 * 工具函数模块导出
 */

export * from './logger';
export * from './deduplicator';
export * from './signature';

/**
 * 安全地解析 JSON
 */
export function safeJsonParse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

/**
 * 延迟执行
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 截断文本到指定长度
 */
export function truncateText(text: string, maxLength: number, suffix = '...'): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength - suffix.length) + suffix;
}

/**
 * 提取 @机器人 后的纯文本内容
 * 飞书消息中 @机器人 的格式为 @_user_xxx
 */
export function extractMentionContent(text: string): string {
  // 移除 @xxx 格式的提及
  return text.replace(/@_user_\d+/g, '').trim();
}

/**
 * 重试执行函数
 */
export async function retry<T>(
  fn: () => Promise<T>,
  options: {
    maxRetries?: number;
    delay?: number;
    backoff?: number;
    onRetry?: (error: Error, attempt: number) => void;
  } = {}
): Promise<T> {
  const { maxRetries = 3, delay = 1000, backoff = 2, onRetry } = options;

  let lastError: Error = new Error('Unknown error');

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      if (attempt < maxRetries) {
        onRetry?.(lastError, attempt);
        await sleep(delay * Math.pow(backoff, attempt - 1));
      }
    }
  }

  throw lastError;
}

/**
 * 生成唯一 ID
 */
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * 节流函数：限制函数执行频率
 * 结合防抖机制，确保最后一次调用一定会执行
 * 
 * @param fn 要节流的函数
 * @param delay 节流延迟时间（毫秒）
 * @returns 节流后的函数和立即执行函数
 */
export function createThrottledUpdater<T extends (...args: any[]) => Promise<any>>(
  fn: T,
  delay: number = 200
): {
  throttled: T;
  flush: () => Promise<void>;
} {
  let lastExecTime = 0;
  let pendingExecution: NodeJS.Timeout | null = null;
  let lastArgs: Parameters<T> | null = null;
  let isExecuting = false;

  const throttled = (async (...args: Parameters<T>) => {
    lastArgs = args;
    const now = Date.now();
    const timeSinceLastExec = now - lastExecTime;

    // 如果距离上次执行时间超过 delay 且当前没有在执行，立即执行
    if (timeSinceLastExec >= delay && !isExecuting) {
      lastExecTime = now;
      isExecuting = true;
      
      // 清除之前的待执行任务
      if (pendingExecution) {
        clearTimeout(pendingExecution);
        pendingExecution = null;
      }

      try {
        await fn(...args);
      } finally {
        isExecuting = false;
      }
    } else {
      // 否则，安排延迟执行（防抖机制，确保最后一次调用会执行）
      if (pendingExecution) {
        clearTimeout(pendingExecution);
      }
      
      const waitTime = Math.max(0, delay - timeSinceLastExec);
      pendingExecution = setTimeout(async () => {
        if (lastArgs && !isExecuting) {
          lastExecTime = Date.now();
          isExecuting = true;
          const argsToUse = lastArgs;
          lastArgs = null;
          try {
            await fn(...argsToUse);
          } finally {
            isExecuting = false;
          }
        }
        pendingExecution = null;
      }, waitTime);
    }
  }) as T;

  const flush = async (): Promise<void> => {
    if (pendingExecution) {
      clearTimeout(pendingExecution);
      pendingExecution = null;
    }
    if (lastArgs && !isExecuting) {
      isExecuting = true;
      const argsToUse = lastArgs;
      lastArgs = null;
      try {
        await fn(...argsToUse);
      } finally {
        isExecuting = false;
      }
    }
  };

  return { throttled, flush };
}
