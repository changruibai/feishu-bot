/**
 * 应用配置模块
 * 统一管理所有环境变量和配置项
 */

import dotenv from 'dotenv';
import path from 'path';

// 加载环境变量
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

/**
 * 获取必需的环境变量，不存在则抛出错误
 */
function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/**
 * 获取可选的环境变量
 */
function getOptionalEnv(key: string, defaultValue: string): string {
  return process.env[key] || defaultValue;
}

/**
 * 飞书配置
 */
export const feishuConfig = {
  /** 应用 ID */
  appId: getRequiredEnv('FEISHU_APP_ID'),
  /** 应用密钥 */
  appSecret: getRequiredEnv('FEISHU_APP_SECRET'),
  /** 事件订阅验证令牌 */
  verificationToken: getRequiredEnv('FEISHU_VERIFICATION_TOKEN'),
  /** 消息加密密钥（可选） */
  encryptKey: getOptionalEnv('FEISHU_ENCRYPT_KEY', ''),
} as const;

/**
 * OpenAI 配置
 */
export const openaiConfig = {
  /** API Key */
  apiKey: getRequiredEnv('OPENAI_API_KEY'),
  /** API Base URL */
  baseURL: getOptionalEnv('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
  /** 使用的模型 */
  model: getOptionalEnv('OPENAI_MODEL', 'gpt-4o-mini'),
  /** 请求超时时间（毫秒） */
  timeout: parseInt(getOptionalEnv('OPENAI_TIMEOUT', '60000'), 10),
  /** 最大 token 数 */
  maxTokens: parseInt(getOptionalEnv('OPENAI_MAX_TOKENS', '2048'), 10),
} as const;

/**
 * 服务器配置
 */
export const serverConfig = {
  /** 服务端口 */
  port: parseInt(getOptionalEnv('PORT', '3000'), 10),
  /** 运行环境 */
  nodeEnv: getOptionalEnv('NODE_ENV', 'development'),
  /** 是否为生产环境 */
  isProduction: getOptionalEnv('NODE_ENV', 'development') === 'production',
} as const;

/**
 * 机器人模式配置
 */
export const botModeConfig = {
  /** 启用 Webhook 模式 */
  enableWebhook: getOptionalEnv('ENABLE_WEBHOOK', 'true') === 'true',
  /** 启用长连接模式 */
  enableLongConnection: getOptionalEnv('ENABLE_LONG_CONNECTION', 'true') === 'true',
} as const;

/**
 * 日志配置
 */
export const logConfig = {
  /** 日志级别 */
  level: getOptionalEnv('LOG_LEVEL', 'info'),
  /** 日志文件路径 */
  filePath: getOptionalEnv('LOG_FILE_PATH', ''),
} as const;

/**
 * 消息处理配置
 */
export const messageConfig = {
  /** 事件去重缓存过期时间（秒） */
  eventDeduplicateTTL: 300,
  /** 最大消息长度（飞书限制） */
  maxMessageLength: 4000,
} as const;

/**
 * 系统提示词
 */
export const systemPrompt = `你是一个智能助手，运行在飞书机器人中。
- 请用简洁、友好的方式回答用户的问题
- 如果不确定答案，请诚实地说明
- 支持 Markdown 格式回复
- 保持专业但不失亲切`;

export default {
  feishu: feishuConfig,
  openai: openaiConfig,
  server: serverConfig,
  botMode: botModeConfig,
  log: logConfig,
  message: messageConfig,
  systemPrompt,
};
