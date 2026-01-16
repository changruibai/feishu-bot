/**
 * Express 应用配置
 */

import express, { Express, Request, Response, NextFunction } from 'express';
import { createModuleLogger } from './utils';
import { webhookRouter } from './routes';

const logger = createModuleLogger('App');

/**
 * 创建 Express 应用
 */
export function createApp(): Express {
  const app = express();

  // 保存原始请求体（用于签名验证）
  app.use(express.json({
    verify: (req: Request, _res: Response, buf: Buffer) => {
      (req as Request & { rawBody: string }).rawBody = buf.toString('utf-8');
    },
  }));

  // 请求日志中间件
  app.use((req: Request, _res: Response, next: NextFunction) => {
    logger.debug('Incoming request', {
      method: req.method,
      path: req.path,
      ip: req.ip,
    });
    next();
  });

  // 挂载路由
  app.use('/api', webhookRouter);

  // 根路径
  app.get('/', (_req: Request, res: Response) => {
    res.json({
      name: 'Feishu Bot',
      version: '1.0.0',
      status: 'running',
      endpoints: {
        webhook: '/api/webhook',
        health: '/api/health',
      },
    });
  });

  // 404 处理
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });

  // 错误处理中间件
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error('Unhandled error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Internal Server Error' });
  });

  return app;
}

export default createApp;
