# 项目约定

## 网页上线

- 用户说「上线」时，将本次要上线的改动提交并推送到远程 `main`，由 [GitHub Actions 发布工作流](.github/workflows/deploy-oss.yml) 自动构建、上传前端 OSS、刷新 CDN 并执行线上验收。
- 按推送的提交 SHA 找到对应的 Actions 运行并等待完成。确认 OSS 校验、CDN 刷新、公网资源和浏览器验收全部通过后，再向用户报告上线成功，并附上运行链接。若失败，检查日志并处理可恢复的问题。仍无法完成时，说明具体卡在哪一步。
- 本机 `npm run publish:oss` 仅用于应急发布，与 Actions 共用 OSS 发布锁。使用本机发布时，仍需刷新 CDN 并完成线上验收。具体操作见[阿里云前端部署说明](docs/aliyun-frontend-deployment.md)。

## 空间深度上线

涉及 UniDepth、空间深度推理或结果写入的更新，上线时按以下顺序执行。

1. 核对生产 Supabase 的迁移记录。先应用本次缺少的迁移并确认生效，已登记且生效的迁移直接进入下一步。
2. 更新并重启生产 GPU worker，确认它连接的是生产 Supabase，并在处理任务时加载本次目标模型。
3. 通过生产队列实际处理一张测试照片。确认 `photo_spatial.status` 为 `ready`、`photo_spatial.model` 与本次目标模型版本一致，再报告上线成功。使用临时测试记录时，验收后清理该记录及生成的深度文件。

在 Windows GPU 主机执行 `npm run spatial:publish` 完成上述流程。本次有新增迁移时，将对应 SQL 文件名作为命令参数传入。用法和日志位置见[空间场景部署说明](docs/spatial-scenes.md)。

## 胶片照片上传与边框

- 上传或编辑胶片照片时，保留正确的胶片分类及胶卷类型（前端 `filmStock`、存储字段 `film_stock`；兼容已有 `film_stock:` 标签）。新上传照片也应按胶卷类型自动匹配边框，图库卡片与灯箱保持一致，不要按照片 ID 单独绑定。
- 胶卷显示名称统一使用官方英文名：`Kodak UltraMax 400`、`FOMAPAN 400`、`FUJIFILM SIMPLE ACE 400`、`Fuji C200`、`Kodak Gold 200`。旧数据、旧标签和管理员输入历史里的 `柯达全能 400`、`科达全能 400`、`富士一次性相机` 等别名通过 `packages/shared/photoCategories.js` 的 `normalizeFilmStockName` 归一为英文并去重；不要删除这些别名映射，也不要改写已存储的旧记录。
- 当前用户指定的边框对应关系：
  - `Fuji C200` → `public/film-frames/fuji-c200.png`。
  - `Kodak Gold 200` → `public/film-frames/kodak-gold-200.png`。
  - `富士一次性相机` / `FUJIFILM SIMPLE ACE 400` → `public/film-frames/fuji-simple-ace.png`，使用用户最后提供的“富士胶片空白电影框扫描效果.png”版本。
  - `FOMAPAN 400` → `public/film-frames/fomapan-400.png`，使用用户提供的“FOMAPAN 400胶片边框.png”。
  - `柯达全能 400` / `科达全能 400` / `Kodak UltraMax 400` → `public/film-frames/kodak-ultramax-400.png`，使用“柯达全能400.png”。
- 边框识别入口为 `src/pages/gallery/components/FilmFrame.tsx` 的 `getFilmFrameStock`。新增胶卷素材时在这里扩展对应关系，并适配图库、灯箱及横竖方向。
- 保留原照片完整画面，只使用素材的胶片边缘，不将素材中间区域覆盖到照片上。其他胶卷暂用默认边框。
