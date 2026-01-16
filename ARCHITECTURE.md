# 飞书智能回复机器人架构文档

## 1️⃣ 总体架构说明

### Webhook 与长连接的区别与共存方式

| 特性 | Webhook 模式 | 长连接模式 |
|------|-------------|-----------|
| **连接方式** | HTTP 回调（被动接收） | WebSocket 长连接（主动监听） |
| **网络要求** | 需要公网可访问的域名/IP | 无需公网，内网即可 |
| **延迟** | 略高（HTTP 建连开销） | 更低（长连接保持） |
| **稳定性** | 依赖飞书推送 | 需要处理重连逻辑 |
| **部署难度** | 需要配置反向代理、HTTPS | 即开即用 |
| **适用场景** | 生产环境、高可用部署 | 开发调试、内网部署 |

**共存方式**：
- 两种模式可以同时启用，通过环境变量 `ENABLE_WEBHOOK` 和 `ENABLE_LONG_CONNECTION` 控制
- 共享统一的消息处理层，确保处理逻辑一致
- 事件去重机制（基于 `event_id`）防止两种模式重复处理同一消息

### 为什么要做统一消息处理层

1. **代码复用**：避免为两种模式编写重复的业务逻辑
2. **一致性保证**：确保无论消息来源，处理结果完全一致
3. **易于扩展**：新增消息来源只需实现适配器，无需修改核心逻辑
4. **测试友好**：可以独立测试消息处理层，不依赖具体接入方式

---

## 2️⃣ 架构图

### 消息流转图

```mermaid
flowchart TB
    subgraph 飞书平台
        User[用户发送消息]
    end
    
    subgraph 消息接入层
        Webhook[Webhook 路由<br>/api/webhook]
        LongConn[长连接适配器<br>WSClient]
    end
    
    subgraph 消息处理层
        Normalizer[消息标准化器<br>StandardMessage]
        Dedup[幂等 & 去重<br>EventDeduplicator]
        Handler[核心消息处理器<br>CoreMessageHandler]
    end
    
    subgraph 业务服务层
        LLM[OpenAI 服务<br>流式响应]
        FeishuSvc[飞书消息服务<br>发送/更新消息]
    end
    
    User -->|HTTP 回调| Webhook
    User -->|WebSocket| LongConn
    
    Webhook --> Normalizer
    LongConn --> Normalizer
    
    Normalizer --> Dedup
    Dedup -->|非重复| Handler
    Dedup -->|重复| Skip[跳过处理]
    
    Handler --> LLM
    LLM -->|流式内容| Handler
    Handler --> FeishuSvc
    FeishuSvc -->|回复消息| 飞书平台
```

### 模块分层图

```mermaid
flowchart TB
    subgraph 入口层
        Server[server.ts<br>服务启动]
        App[app.ts<br>Express 应用]
    end
    
    subgraph 路由层
        Routes[routes/<br>HTTP 路由定义]
    end
    
    subgraph 适配器层
        Adapters[adapters/<br>协议适配器]
    end
    
    subgraph 处理器层
        Handlers[handlers/<br>业务处理器]
    end
    
    subgraph 服务层
        Services[services/<br>外部服务封装]
        LLM[llm/<br>LLM 服务]
    end
    
    subgraph 基础设施
        Utils[utils/<br>工具函数]
        Config[config/<br>配置管理]
        Types[types/<br>类型定义]
    end
    
    Server --> App
    App --> Routes
    Server --> Adapters
    Routes --> Handlers
    Adapters --> Handlers
    Handlers --> Services
    Handlers --> LLM
    Services --> Utils
    LLM --> Utils
    Handlers --> Utils
    Routes --> Config
    Adapters --> Config
    Services --> Config
    LLM --> Config
```

---

## 3️⃣ 飞书配置说明

### 后台需要开启的能力

1. **创建应用**
   - 登录 [飞书开放平台](https://open.feishu.cn/)
   - 创建企业自建应用
   - 记录 `App ID` 和 `App Secret`

2. **添加机器人能力**
   - 应用详情 → 添加应用能力 → 机器人
   - 设置机器人名称和头像

3. **配置权限**
   - 权限管理 → 申请以下权限：
     - `im:message` - 获取与发送单聊、群组消息
     - `im:message:send_as_bot` - 以应用身份发送消息
     - `im:chat:readonly` - 获取群组信息

4. **发布应用**
   - 创建版本并提交审核
   - 或在测试企业中直接使用

### 事件订阅配置（Webhook 模式）

1. **配置请求地址**
   - 事件订阅 → 请求地址（URL）
   - 填入：`https://your-domain.com/api/webhook`
   - 点击验证（需要服务已启动）

2. **添加事件**
   - 添加事件 → 搜索并勾选：
     - `im.message.receive_v1` - 接收消息

3. **获取验证令牌**
   - 记录 `Verification Token`
   - 如果开启加密，记录 `Encrypt Key`

### 长连接模式开启说明

1. **无需配置回调地址**
   - 长连接模式不需要公网地址

2. **确保应用已发布**
   - 长连接需要应用处于可用状态

3. **启动服务**
   - 设置环境变量 `ENABLE_LONG_CONNECTION=true`
   - 启动服务，SDK 会自动建立连接

---

## 4️⃣ 项目结构说明

```
src/
├── server.ts          # 服务器入口，启动 HTTP 和长连接
├── app.ts             # Express 应用配置
├── config/
│   └── index.ts       # 统一配置管理
├── routes/
│   ├── index.ts       # 路由导出
│   └── webhook.ts     # Webhook 路由（签名验证、事件分发）
├── adapters/
│   ├── index.ts       # 适配器导出
│   ├── message-normalizer.ts  # 消息标准化
│   └── long-connection.ts     # 长连接适配器
├── handlers/
│   ├── index.ts       # 处理器导出
│   └── message-handler.ts     # 核心消息处理器
├── services/
│   ├── index.ts       # 服务导出
│   └── feishu-message.ts      # 飞书消息服务
├── llm/
│   ├── index.ts       # LLM 导出
│   └── openai-service.ts      # OpenAI 服务（流式）
├── utils/
│   ├── index.ts       # 工具函数导出
│   ├── logger.ts      # 日志工具
│   ├── deduplicator.ts # 事件去重
│   └── signature.ts   # 签名验证
└── types/
    └── index.ts       # 类型定义
```

### 各层职责

| 层级 | 目录 | 职责 |
|------|------|------|
| 入口层 | `server.ts`, `app.ts` | 启动服务、初始化组件、优雅关闭 |
| 路由层 | `routes/` | HTTP 路由定义、请求验证、响应格式化 |
| 适配器层 | `adapters/` | 协议适配、消息格式转换 |
| 处理器层 | `handlers/` | 核心业务逻辑、消息处理流程 |
| 服务层 | `services/`, `llm/` | 外部服务封装、API 调用 |
| 基础设施 | `utils/`, `config/`, `types/` | 通用工具、配置、类型 |

---

## 5️⃣ 快速开始

### 安装依赖

```bash
npm install
```

### 配置环境变量

```bash
# 复制配置模板
cp env.example .env

# 编辑配置
vim .env
```

必须配置的变量：
- `FEISHU_APP_ID` - 飞书应用 ID
- `FEISHU_APP_SECRET` - 飞书应用密钥
- `FEISHU_VERIFICATION_TOKEN` - 事件订阅验证令牌
- `OPENAI_API_KEY` - OpenAI API Key

### 启动开发服务器

```bash
npm run dev
```

### 生产环境构建

```bash
npm run build
npm start
```

---

## 6️⃣ 关键工程注意事项

### 幂等 & 去重

- **问题**：飞书在 3 秒内未收到响应会重试，可能导致重复处理
- **解决**：基于 `event_id` 的去重机制
- **实现**：`EventDeduplicator` 类，内存缓存 + TTL 过期

```typescript
// 使用示例
if (!eventDeduplicator.tryAcquire(eventId)) {
  // 重复事件，跳过
  return;
}
// 处理完成后标记
eventDeduplicator.markProcessed(eventId);
```

### 飞书超时限制

- **限制**：飞书要求 **3 秒内** 返回 HTTP 响应
- **解决**：
  1. 立即返回 `{ success: true }`
  2. 异步处理消息
  3. 使用"正在思考"占位消息 + 后续更新

### OpenAI 限流

- **问题**：OpenAI 有 RPM/TPM 限制
- **解决**：
  1. 实现重试机制（指数退避）
  2. 捕获 429 错误，返回友好提示
  3. 考虑使用队列削峰（生产环境）

### 日志与调试

- **日志级别**：通过 `LOG_LEVEL` 环境变量控制
- **模块日志**：每个模块使用 `createModuleLogger` 创建带前缀的 logger
- **请求追踪**：基于 `eventId` 追踪整个处理流程

### 常见坑位

1. **JSON 格式错误**
   - 飞书要求返回合法 JSON
   - 即使出错也要返回 `{ success: true }`，避免重试

2. **消息内容格式**
   - 发送消息时 `content` 需要 JSON 字符串化
   - 例如：`content: JSON.stringify({ text: "Hello" })`

3. **@机器人 检测**
   - 群聊消息需要检测 `mentions` 字段
   - 私聊消息直接处理

4. **消息长度限制**
   - 飞书单条消息限制约 4000 字符
   - 超长消息需要截断或分片

5. **长连接重连**
   - SDK 内部处理重连
   - 但需要监控连接状态

---

## 7️⃣ 扩展指南

### 添加多轮对话

当前实现使用内存存储对话上下文，生产环境建议：

```typescript
// 使用 Redis 存储
import Redis from 'ioredis';

class RedisConversationManager {
  private redis: Redis;
  
  async getContext(chatId: string): Promise<ChatMessage[]> {
    const data = await this.redis.get(`conv:${chatId}`);
    return data ? JSON.parse(data) : [];
  }
  
  async saveContext(chatId: string, messages: ChatMessage[]): Promise<void> {
    await this.redis.setex(`conv:${chatId}`, 3600, JSON.stringify(messages));
  }
}
```

### 添加新指令

在 `CoreMessageHandler.handleCommand` 中添加：

```typescript
if (command === '/status') {
  // 实现状态查询
  return { success: true };
}
```

### 支持更多消息类型

1. 修改 `message-normalizer.ts` 处理新类型
2. 在 `handlers/` 添加对应处理器
3. 更新 `feishu-message.ts` 支持发送新类型

---

## 8️⃣ 生产环境建议

### Demo 简化 vs 生产建议

| 方面 | Demo 实现 | 生产建议 |
|------|----------|---------|
| 对话存储 | 内存 Map | Redis / 数据库 |
| 事件去重 | 内存缓存 | Redis 分布式锁 |
| 日志 | 控制台 + 文件 | ELK / 云日志服务 |
| 错误监控 | 本地日志 | Sentry / 云监控 |
| 部署 | 单实例 | K8s / PM2 集群 |
| 消息队列 | 无 | RabbitMQ / Kafka |

### 高可用部署

```
                    ┌─────────────┐
                    │   Nginx     │
                    │  (反向代理)  │
                    └──────┬──────┘
                           │
           ┌───────────────┼───────────────┐
           │               │               │
    ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐
    │   Node 1    │ │   Node 2    │ │   Node 3    │
    │  (Webhook)  │ │  (Webhook)  │ │ (LongConn)  │
    └──────┬──────┘ └──────┬──────┘ └──────┬──────┘
           │               │               │
           └───────────────┼───────────────┘
                           │
                    ┌──────▼──────┐
                    │    Redis    │
                    │  (去重/会话) │
                    └─────────────┘
```

---

*文档版本：1.0.0 | 最后更新：2026-01-15*
