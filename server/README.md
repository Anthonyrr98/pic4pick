# Pic4Pick 后端服务器

> 当前部署与上传契约以 [统一部署指南](../docs/deployment/platforms/backend-deployment-guide.md) 为准；下文部分平台示例保留历史背景，启动入口统一使用 server-enhanced.js。

这是一个用于 Pic4Pick 项目的后端服务器，提供图片上传、存储和管理功能。

## 管理端列表与审核

`GET /api/admin/photos` 按作品 ID 分页读取全部记录，按创建时间从新到旧返回。任一页读取失败会让整个请求失败，客户端保留上次成功的列表。

审核使用 `PATCH /api/admin/photos/:id`，只传 `status` 和可选的 `reject_reason`。通过或拒绝仅能处理待审作品，重新提交仅能处理已拒绝的作品。并发审核或作品已删除时返回 409。普通编辑找不到作品时返回 404。成功响应的 `data` 包含更新后的单条记录，批量操作结束后统一刷新列表。

## 管理端作品删除与图片清理

`DELETE /api/admin/photos/:id` 统一处理单张和批量删除。后端先把图片清理任务写入现有的 `app_settings` 表（`oss_cleanup:<作品 id>`），再删除作品记录，确认记录不存在后才删除对应 OSS 原图和高清预览。其他作品仍引用的图片会保留，不会猜测并删除其他目录中的同名文件。

数据库或任务持久化失败时，不删除图片。图片清理失败时，接口返回 `cleanup.pending: true`，前台明确显示清理待重试；任务会保留在数据库，后端启动时及之后每 5 分钟自动重试，每轮最多 20 项。需要现有的 `app_settings` 表、后端 service role 配置以及 OSS 配置，不需要新增迁移。该表应保持管理端专用访问权限。

上传提交使用稳定的作品 UUID：`/api/upload/oss` 接受 `uploadId`，在写 OSS 前将原图、预览的精确路径登记到 `app_settings`（`photo_upload:<UUID>`）。成功上传可保留 48 小时供作品信息保存失败后重试；浏览器以文件内容 SHA-256 缓存同一次提交的 ID 和公共图片 URL，重新选择相同文件或刷新页面后重试不会生成另一条作品。重复保存仅返回已有记录，不覆盖后续编辑或审核状态。

部分上传失败时立即清理；清理失败或用户放弃提交时由启动及每 5 分钟的后台任务重试。未提交的成功上传在 48 小时后清理，重试上传或保存会延长保留时间。清理前检查作品 ID 和其他作品的图片引用，数据库查询失败时保留文件。已过期并被清理的上传会返回 410，前端清除 URL 缓存，下一次提交重新上传。前后端需一起发布；使用独立 OSS 上传后端时，该后端也需配置同一 Supabase 管理端数据库。

前端与后端需一起更新，确保前端删除请求使用上述流程。可在仓库根目录运行 `npm run test:admin` 验证数据库失败、OSS 失败和重启恢复等情况。

## 功能特性

### 点赞邮件通知（163 邮箱）

成功调用 `PATCH /api/photos/:id/likes` 新增点赞（`delta: 1`）后，后端异步发送邮件，包含照片标题、当前点赞数、北京时间、点赞 IP 和照片原图链接。配置 `PUBLIC_SITE_URL` 时也会提供图库链接。取消点赞、无效请求、数据库更新失败及不可公开的作品不发通知。邮件发送无需前端修改；IP 记录需应用下方数据库迁移。

在 163 邮箱网页版的“设置 → POP3/SMTP/IMAP”中开启 SMTP 服务并获取客户端授权码，参见 [163 邮箱授权码操作说明](https://consumer.huawei.com/cn/support/content/zh-cn15872099/)。把以下配置放入 `server/.env`；线上部署则设置在**实际处理点赞接口的后端**环境变量中：

```dotenv
LIKE_EMAIL_ENABLED=true
SMTP_HOST=smtp.163.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=你的邮箱@163.com
SMTP_PASS=你的SMTP授权码
# 可留空，默认发给 SMTP_USER，也可填写另一个接收邮箱
LIKE_NOTIFICATION_TO=
# 可选：实际图库网址
PUBLIC_SITE_URL=
```

后端需 Node.js 20 或以上，仓库 Dockerfile 已使用 Node.js 22。在 `server` 目录安装新依赖（`npm ci`）并重启后端。授权码只放后端环境变量，不放 `VITE_*` 或提交到 Git。SMTP 使用 TLS 加密连接。缺少配置时关闭邮件通知，已启用但配置无效时记录告警，点赞仍可用。

在 `server` 目录运行 `npm run mail:test` 检查 SMTP 连接和认证；运行 `npm run mail:test -- --send` 向配置的接收邮箱发送一封测试通知。仓库根目录运行 `npm run test:likes` 验证点赞通知行为。

Render 免费实例限制出站 SMTP 端口 25、465、587（[官方说明](https://render.com/docs/free)）。163 的加密 SMTP 994 端口已在本地通过连接和认证测试，`render.yaml` 使用 `SMTP_PORT=994`、`SMTP_SECURE=true`；实际从 Render 发信仍需上线验证。发件地址、收件地址和授权码需配置到 Render 环境变量，不能仅保存在本地 `.env`。

线上可用管理员 Bearer token 调用 `POST /api/admin/notifications/likes/test`，从实际后端验证 SMTP 并发送测试通知，不修改照片或点赞数。此接口只向后端配置的收件邮箱发信，不接受自定义收件地址，每个 IP 每小时最多 5 次。

### 点赞 IP 记录

先核对数据库已按顺序应用 `20261012072633_record_photo_like_ips.sql` 与 `20261107175941_harden_photo_likes_and_gallery_paging.sql`，再发布支持 `PATCH /api/v2/photos/:id/likes` 的后端，最后发布 Web 和 iOS。v2 请求包含 `delta` 和随机 UUID v4 `operationId`，同一操作可重试并返回当前计数，操作 ID 与不同作品或增量组合会返回 409。旧版 Web 和 iOS 的点赞路由继续接收只含 `delta` 的请求。

新版 Web 和 iOS 在确认前复用同一操作 ID。Web 首次收到 429 时恢复原状态。响应丢失时自动重试一次，仍无法确认时允许在 7 天内再次点击同一张照片的爱心继续重试。确认成功后，页面和缓存都使用服务端返回的计数。

IP 来自 Express 的 `req.ip`，支持 IPv4 / IPv6。IPv4 映射地址会去掉 `::ffff:` 前缀。Render Web 服务沿用单跳代理信任，使用转发链中距离应用最近的地址。本地直连默认使用套接字地址，忽略客户端提供的转发头。如果将服务接入私有网络或改变入口路径，需按实际代理地址重新配置并验证限流。[Express 代理说明](https://expressjs.com/en/guide/behind-proxies/) · [Render 私有网络说明](https://render.com/docs/private-network)

点赞记录使用网络连接识别出的来源地址。共用网络、代理和 VPN 下，多个访客可能共用同一个 IP。该地址用于记录来源和短期限流。

成功新增点赞的 IP、作品 ID 和时间一起写入 `photo_like_events`。匿名与普通登录角色无权访问。管理员可通过 Bearer token 调用 `GET /api/admin/like-events?photoId=<可选照片UUID>&limit=50&offset=0`。数据库作业 `purge-expired-photo-likes` 每 15 分钟清理超过 7 天的事件和超过 30 天的操作记录。上线后在 Supabase Cron 核对最近执行结果，并用测试记录确认清理生效。

收到隐私删除请求后，在私下核验请求范围与来源地址，再由授权维护者调用 `delete_photo_like_ip(inet)`，向请求人确认结果。工单只记录编号、执行时间和删除行数。该操作删除事件记录，计数保留。新邮件只包含作品和点赞数。还需核查历史通知邮件、服务商日志及备份的保留和删除设置。

服务器拒绝压缩的 JSON 和 URL 编码请求体，解析前限流，未压缩正文上限 1 MiB。上传仍通过经过鉴权的 multipart 端点。

- ✅ 图片上传（支持 JPG、PNG、GIF、WebP）
- ✅ 文件大小限制（默认 10MB）
- ✅ 图片优化和压缩（使用 Sharp）
- ✅ 静态文件服务
- ✅ 图片删除
- ✅ 图片列表查询
- ✅ CORS 支持
- ✅ 错误处理

## 快速开始

### 1. 安装依赖

```bash
cd server
npm install
```

### 2. 启动服务器

```bash
# 开发模式（自动重启）
npm run dev

# 生产模式
npm start
```

服务器将在 `http://localhost:3001` 启动。

## API 接口

### 1. 健康检查

```
GET /api/health
```

### 2. 上传图片

```
POST /api/upload
Content-Type: multipart/form-data

参数:
- file: 图片文件（必需）
- filename: 自定义文件名（可选）
- optimize: 是否优化图片，'true' 或 'false'（可选）
```

响应示例：
```json
{
  "success": true,
  "url": "http://localhost:3001/uploads/pic4pick/1234567890-abc.jpg",
  "filename": "1234567890-abc.jpg",
  "originalName": "photo.jpg",
  "size": 1024000,
  "message": "上传成功"
}
```

### 3. 删除图片

```
DELETE /api/upload/:filename
```

### 4. 获取图片列表

```
GET /api/images
```

## 部署指南

**📖 详细的部署指南请查看：[DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md)**

该指南包含：
- 如何获取后端服务器地址
- Railway、Render、Fly.io 等平台的部署步骤
- VPS 服务器部署方法
- 环境变量配置说明

---

## 部署选项

### 选项 1: 本地文件系统（当前实现）

图片存储在服务器的 `uploads/pic4pick/` 目录中。

**优点：**
- 简单易用
- 无需额外配置

**缺点：**
- 需要服务器有足够的存储空间
- 备份和扩展性较差

### 选项 2: 云存储服务

可以修改代码以支持云存储：

#### AWS S3
```javascript
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});
```

#### 阿里云 OSS
```javascript
import OSS from 'ali-oss';

const client = new OSS({
  region: process.env.ALIYUN_OSS_REGION,
  accessKeyId: process.env.ALIYUN_OSS_ACCESS_KEY_ID,
  accessKeySecret: process.env.ALIYUN_OSS_ACCESS_KEY_SECRET,
  bucket: process.env.ALIYUN_OSS_BUCKET,
});
```

#### 腾讯云 COS
```javascript
import COS from 'cos-nodejs-sdk-v5';

const cos = new COS({
  SecretId: process.env.TENCENT_SECRET_ID,
  SecretKey: process.env.TENCENT_SECRET_KEY,
});
```

### 选项 3: 数据库存储

可以将图片元数据存储在数据库中：

- **PostgreSQL** + **PostGIS**（支持地理位置查询）
- **MongoDB**（灵活的文档存储）
- **MySQL**（传统关系型数据库）

## 前端配置

在前端管理面板中：

1. 选择"存储设置"
2. 选择"后端 API"
3. 配置 API 地址：`http://localhost:3001/api/upload`

## 生产环境部署

### 使用 PM2

```bash
npm install -g pm2
pm2 start server-enhanced.js --name pic4pick-server
pm2 save
pm2 startup
```

### 使用 Docker

创建 `Dockerfile`：

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
EXPOSE 3001
CMD ["node", "server-enhanced.js"]
```

构建和运行：

```bash
docker build -t pic4pick-server .
docker run -p 3001:3001 -v $(pwd)/uploads:/app/uploads pic4pick-server
```

### 使用 Nginx 反向代理

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 前端静态文件
    location / {
        root /var/www/pic4pick/dist;
        try_files $uri $uri/ /index.html;
    }

    # 后端 API
    location /api {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # 上传的文件
    location /uploads {
        proxy_pass http://localhost:3001;
    }
}
```

## 安全建议

1. **添加身份验证**：使用 JWT 或 Session
2. **文件类型验证**：只允许图片文件
3. **文件大小限制**：防止大文件攻击
4. **速率限制**：防止恶意上传
5. **HTTPS**：生产环境使用 HTTPS
6. **CORS 配置**：限制允许的域名

## 扩展功能

- [ ] 图片裁剪和缩放
- [ ] 水印添加
- [ ] 图片格式转换
- [ ] CDN 集成
- [ ] 图片元数据提取（EXIF）
- [ ] 批量上传
- [ ] 图片搜索和标签

