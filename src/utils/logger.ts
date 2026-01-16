/**
 * 日志工具模块
 * 基于 Winston 的统一日志管理
 */

import winston from 'winston';
import { logConfig, serverConfig } from '../config';

const { combine, timestamp, printf, colorize, errors } = winston.format;

/**
 * 自定义日志格式
 */
const logFormat = printf(({ level, message, timestamp: ts, ...meta }) => {
  const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  return `[${ts}] [${level}]${metaStr} ${message}`;
});

/**
 * 创建 Winston Logger 实例
 */
const transports: winston.transport[] = [
  // 控制台输出
  new winston.transports.Console({
    format: combine(
      colorize({ all: true }),
      timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      errors({ stack: true }),
      logFormat
    ),
  }),
];

// 生产环境添加文件输出
if (logConfig.filePath && serverConfig.isProduction) {
  transports.push(
    new winston.transports.File({
      filename: logConfig.filePath,
      format: combine(
        timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        errors({ stack: true }),
        logFormat
      ),
    })
  );
}

/**
 * Logger 实例
 */
export const logger = winston.createLogger({
  level: logConfig.level,
  transports,
});

/**
 * 创建带有模块前缀的 logger
 */
export function createModuleLogger(moduleName: string) {
  return {
    info: (message: string, meta?: Record<string, unknown>) =>
      logger.info(`[${moduleName}] ${message}`, meta),
    warn: (message: string, meta?: Record<string, unknown>) =>
      logger.warn(`[${moduleName}] ${message}`, meta),
    error: (message: string, meta?: Record<string, unknown>) =>
      logger.error(`[${moduleName}] ${message}`, meta),
    debug: (message: string, meta?: Record<string, unknown>) =>
      logger.debug(`[${moduleName}] ${message}`, meta),
  };
}

export default logger;
