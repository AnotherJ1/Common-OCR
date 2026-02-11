# Common-OCR

> 多平台 OCR 统一集成服务 — 一个接口调用所有 OCR 平台

当前版本：`v0.3.0`

## 简介

Common-OCR 是一个面向个人/内网使用的 OCR 聚合服务，将百度、腾讯、阿里云、华为云、京东云、Azure、AWS Textract、OCR.space 等主流 OCR 平台统一到一个 API 接口中。支持自动调度、优先级降级、配额管理和用量统计。

## 核心特性

- **8 大平台全覆盖**：国内外主流 OCR 平台开箱即用
- **统一 API**：一个接口，自动调度或指定平台
- **智能降级**：按优先级自动切换，单平台故障不影响服务
- **配额管理**：按日/月/总量跟踪用量，超限自动跳过
- **异步任务**：PDF 等大文件通过任务队列异步处理
- **Web 管理界面**：可视化配置平台凭证、查看用量统计
- **Prometheus + Grafana**：内置监控指标和仪表盘
- **零鉴权设计**：内网环境无需 API Key 即可调用

## 平台支持

| 平台 | 凭证字段 | 免费额度 (参考) | 申请地址 |
| :--- | :--- | :--- | :--- |
| 百度智能云 | `apiKey`, `secretKey` | 每月 1000 次 | [申请](https://console.bce.baidu.com/ai/?fromai=1#/ai/ocr/overview/index) |
| 腾讯云 | `secretId`, `secretKey`, `region` | 每月 1000 次 | [申请](https://console.cloud.tencent.com/ocr/general) |
| 阿里云 | `accessKeyId`, `accessKeySecret`, `region`(可选) | 每月 500 次 | [申请](https://ocr.console.aliyun.com/) |
| 华为云 | `ak`, `sk`, `region` | 每月 1000 次 | [申请](https://www.huaweicloud.com/product/ocr.html) |
| 京东云 | `accessKey`, `secretKey`, `region` | 每日 500 次 | [申请](https://www.jdcloud.com/cn/products/ocr) |
| Azure AI | `endpoint`, `apiKey` | 每月 5000 页 | [申请](https://portal.azure.com/#create/Microsoft.CognitiveServicesComputerVision) |
| AWS Textract | `accessKeyId`, `secretAccessKey`, `region`, `sessionToken`(可选) | 每月 1000 页 | [申请](https://aws.amazon.com/textract/) |
| OCR.space | `apiKey` | 每日 500 次 | [申请](https://ocr.space/OCRAPI) |

## 快速开始

### 1. 安装与构建

```bash
npm install
npm run bootstrap
npm run build
```

### 2. 启动

```bash
# 开发模式
npm run dev

# 生产模式
npm start
```

### 3. 初始化

首次启动后访问 http://localhost:7000，切换到"管理"选项卡，点击"初始化数据库"。

或通过命令行：

```bash
curl -X POST http://localhost:7000/admin/init
```
![初始化](img/1.初始化.png)

### 4. 配置凭证

在管理面板的"平台配置"中，点击对应平台的"配置凭证"，填入对应的 Key 并保存。
![配置凭证](img/2.配置凭证.png)

### 5. OCR测试

![OCR测试](img/3.使用OCR识别.png)

## API 接口文档

### POST /v1/ocr/image — 图片识别

支持 JSON 和 multipart/form-data 两种方式。

#### JSON 方式

```bash
curl -X POST http://localhost:7000/v1/ocr/image \
  -H "Content-Type: application/json" \
  -d '{
    "imageBase64": "<图片Base64>",
    "mimeType": "image/png",
    "language": "zh",
    "provider": "baidu"
  }'
```

#### 文件上传方式

```bash
curl -X POST http://localhost:7000/v1/ocr/image \
  -F "file=@/path/to/image.png" \
  -F "provider=baidu" \
  -F "language=zh"
```

#### 请求参数

| 参数 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `imageBase64` | string | 是(JSON) | 图片 Base64 编码 |
| `file` | file | 是(form-data) | 图片文件 |
| `mimeType` | string | 否 | MIME 类型，如 `image/png`。文件上传时自动识别 |
| `language` | string | 否 | 识别语言：`zh`、`en`、`ja`、`ko`。不传使用平台默认值 |
| `provider` | string | 否 | 指定平台：`baidu`、`tencent`、`aliyun`、`huawei`、`jdcloud`、`azure`、`aws_textract`、`ocrspace`。不传则按优先级自动分配 |

#### 成功响应 (200)

```json
{
  "requestId": "550e8400-e29b-41d4-a716-446655440000",
  "provider": "baidu",
  "capability": "general_text",
  "text": "识别出的文字内容",
  "confidence": null,
  "blocks": [],
  "quotaUsed": { "unit": "image", "used": 1 },
  "latencyMs": 1234,
  "warnings": []
}
```

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `requestId` | string | 请求唯一标识 (UUID) |
| `provider` | string | 实际使用的平台 |
| `capability` | string | `general_text` / `pdf` |
| `text` | string | 识别文本，多行以 `\n` 分隔 |
| `confidence` | number \| null | 平均置信度 (0~1)，部分平台不返回 |
| `blocks` | array | 文本块详情（坐标、置信度），部分平台支持 |
| `quotaUsed.unit` | string | 计量单位：`image` / `page` / `request` |
| `quotaUsed.used` | number | 消耗配额数 |
| `latencyMs` | number | 耗时（毫秒） |
| `warnings` | array | 警告信息 |

### POST /v1/ocr/images — 批量图片识别

```bash
curl -X POST http://localhost:7000/v1/ocr/images \
  -F "files=@image1.png" \
  -F "files=@image2.jpg" \
  -F "provider=tencent"
```

| 参数 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `files` | file[] | 是 | 多个图片文件 |
| `provider` | string | 否 | 指定平台，不传则自动分配 |

响应：`{ "results": [OcrResult, ...] }`

### POST /v1/ocr/pdf — 提交 PDF 异步任务

```bash
curl -X POST http://localhost:7000/v1/ocr/pdf \
  -F "file=@document.pdf" \
  -F "provider=azure"
```

响应：`{ "jobId": "...", "requestId": "...", "status": "queued" }`

### GET /v1/ocr/jobs/:id — 查询任务状态

响应：`{ "id": "...", "status": "queued|running|succeeded|failed", "requestId": "...", "createdAt": "...", "updatedAt": "..." }`

### GET /v1/ocr/jobs/:id/result — 获取任务结果

任务状态为 `succeeded` 时可调用，返回 `OcrResult`。

### 错误码

| 错误码 | HTTP 状态码 | 说明 |
| :--- | :--- | :--- |
| `BAD_REQUEST` | 400 | 参数无效或缺少图片 |
| `AUTH_FAILED` | 401 | 平台凭证缺失或无效 |
| `RATE_LIMITED` | 429 | 请求频率超限 (10 req/s per IP) |
| `QUOTA_EXCEEDED` | 503 | 配额已用尽 |
| `PROVIDER_UNAVAILABLE` | 503 | 所有平台均不可用 |
| `TIMEOUT` | 504 | 平台响应超时 |
| `PROVIDER_BUG` | 502 | 平台返回异常 |

### 其他接口

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| POST | `/admin/init` | 初始化数据库 |
| GET | `/platforms` | 获取平台列表 |
| POST | `/platforms` | 创建平台 |
| PUT | `/platforms/:id` | 更新平台配置 |
| GET | `/platforms/:id/credentials` | 获取平台凭证 |
| PUT | `/platforms/:id/credentials` | 保存平台凭证 |
| GET | `/usage/counters` | 用量统计 |
| GET | `/usage/logs?limit=100` | 调用日志 |
| GET | `/healthz` | 健康检查 |
| GET | `/metrics` | Prometheus 指标 |

## 环境配置

创建 `.env` 文件（可选）：

```bash
PORT=7000              # 服务端口，默认 7000
STORE_MODE=json        # 存储模式：json（默认）或 access
ACCESS_DB_PATH=...     # Access 数据库路径（仅 access 模式）
MASTER_KEY=...         # 凭证加密主密钥（必填）
```

> **注意**：数据文件 `services/ocr-app/data/common-ocr.json` 包含平台凭证等敏感信息，已通过 `.gitignore` 排除。首次使用请参考 `services/ocr-app/data/common-ocr.example.json` 模板，或直接通过管理界面初始化。

## 项目结构

```
packages/shared/          # 共享类型、工具函数（加解密、HTTP、错误处理）
services/ocr-app/         # 后端服务
  src/adapters/           #   OCR 平台适配器（百度、腾讯、阿里云等）
  src/store.ts            #   数据持久层（JSON / Access）
  src/index.ts            #   Fastify 服务入口
  data/                   #   运行时数据（凭证等，不提交到仓库）
services/web-frontend/    # React 前端（Vite 构建）
deploy/                   # Prometheus + Grafana 监控配置
```

## 版本规范

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)：

- **主版本号 (MAJOR)**：不兼容的 API 变更
- **次版本号 (MINOR)**：向下兼容的功能新增
- **修订号 (PATCH)**：向下兼容的问题修复

### 版本历史

- `v0.3.0` — 新增阿里云、华为云、京东云、AWS Textract 适配器；新增批量识别接口；修复多项 Bug
- `v0.2.0` — 实现百度、腾讯、Azure、OCR.space 四平台适配器；Web 管理界面；配额管理
- `v0.1.0` — 项目初始化，基础架构搭建

## 后续开发计划

### v0.4.0
- [ ] 支持 Google Cloud Vision OCR
- [ ] 支持表格识别（structured data extraction）
- [ ] 凭证加密存储（替换当前 Base64 明文方案）

### v0.5.0
- [ ] 用户认证与多租户支持
- [ ] API Key 鉴权与调用限额
- [ ] 前端仪表盘优化（图表展示用量趋势）

### v1.0.0
- [ ] 生产级部署方案（Docker 镜像发布）
- [ ] 完整的自动化测试覆盖
- [ ] 接口文档（OpenAPI / Swagger）
- [ ] 支持 WebSocket 实时任务状态推送
