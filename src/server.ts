/**
 * 服务器入口
 * 启动 HTTP 服务器和长连接
 */

import { createApp } from './app';
import { createModuleLogger, eventDeduplicator } from './utils';
import { serverConfig, botModeConfig } from './config';
import { getLongConnectionAdapter } from './adapters';
import { getMessageHandler } from './handlers';

const logger = createModuleLogger('Server');

/**
 * 启动服务器
 */
async function startServer(): Promise<void> {
  logger.info('Starting Feishu Bot Server...', {
    nodeEnv: serverConfig.nodeEnv,
    enableWebhook: botModeConfig.enableWebhook,
    enableLongConnection: botModeConfig.enableLongConnection,
  });

  // 获取消息处理器
  const messageHandler = getMessageHandler();

  // 启动 Webhook 模式（HTTP 服务器）
  if (botModeConfig.enableWebhook) {
    const app = createApp();
    
    app.listen(serverConfig.port, () => {
      logger.info(`HTTP server started on port ${serverConfig.port}`);
      logger.info(`Webhook endpoint: http://localhost:${serverConfig.port}/api/webhook`);
      logger.info(`Health check: http://localhost:${serverConfig.port}/api/health`);
    });
  }

  // 启动长连接模式
  if (botModeConfig.enableLongConnection) {
    try {
      const longConnection = getLongConnectionAdapter();
      longConnection.setMessageHandler(messageHandler);
      await longConnection.start();
      logger.info('Long connection mode started');
    } catch (error) {
      logger.error('Failed to start long connection', { error });
      // 长连接失败不影响 Webhook 模式
      if (!botModeConfig.enableWebhook) {
        throw error;
      }
    }
  }

  // 如果两种模式都没启用，发出警告
  if (!botModeConfig.enableWebhook && !botModeConfig.enableLongConnection) {
    logger.warn('Neither Webhook nor Long Connection mode is enabled!');
  }
}

/**
 * 优雅关闭
 */
function setupGracefulShutdown(): void {
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down gracefully...`);

    // 停止去重器
    eventDeduplicator.stop();

    // 停止长连接
    if (botModeConfig.enableLongConnection) {
      const longConnection = getLongConnectionAdapter();
      await longConnection.stop();
    }

    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * 未捕获异常处理
 */
function setupErrorHandlers(): void {
  process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception', { error: error.message, stack: error.stack });
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', { reason });
    process.exit(1);
  });
}

/**
 * 主函数
 */
async function main(): Promise<void> {
  setupErrorHandlers();
  setupGracefulShutdown();

  try {
    await startServer();
  } catch (error) {
    logger.error('Failed to start server', { error });
    process.exit(1);
  }
}

// 启动服务
main();
