# RunningHub 数字人工作台

用一张人物照片和一段音频生成口播视频。在同一页选择工作流、整理素材和查看任务。支持通用版、快速版、商汤版，默认使用 Plus 48G。

- **生成**　可选 1.1 倍保音高变速，支持并发提交、进度与耗时查看、取消任务、重新编辑。
- **素材**　可手动上传图片、音频和视频。支持拖动复用、排序、置顶、重命名和下载。
- **协作**　支持姓名名单、私密或公开文件夹、多层子目录。子目录继承上级权限。文件保留 7 天。

### 成片调色

三个工作流的成片默认使用同一套 HSL 调色。红色、橙色明亮度各加 1 个百分点，黄色色相减 1°、明亮度加 3 个百分点、饱和度减 1 个百分点。手动上传的素材保持原样。

站内预览实时调色。鼠标悬停在成片上，点击下载图标即可导出，也可在详情页点击「下载」。两个入口使用相同的调色参数，以原视频码率为上限进行高质量 H.264 有损编码，保留分辨率、帧时间和原音轨。导出的 MP4 体积会随画面复杂度有所浮动。导出期间请保持网页打开。导出组件使用本地托管的 [ffmpeg.wasm](public/video-licenses.txt)。用 `node test-grade.mjs` 可验证色值、体积、画质、帧时间和音频。

## 本地试用

建议使用 Node.js 24 LTS 和 npm。在项目根目录依次运行以下命令。

```sh
npm ci
node -e "const fs=require('node:fs');fs.copyFileSync('.dev.vars.example','.dev.vars',fs.constants.COPYFILE_EXCL)"
npm run db:local
npm run dev -- --host 127.0.0.1
```

打开 [本地工作台](http://127.0.0.1:5173/)，可用 `测试甲` 或 `测试乙` 登录。复制命令会保护已有的 `.dev.vars`，已有配置时跳过这一步。示例配置可浏览看板、建文件夹和管理本地素材，不会提交付费任务。

## 接入 RunningHub

实际部署时在服务端设置下列变量。密钥和真实名单不要写入前端、Git 或公开的配置文件。

| 变量 | 用途 |
| --- | --- |
| `STAFF_NAMES` | 用逗号或空格分隔允许登录的中文姓名。部署前替换测试名单。 |
| `RUNNINGHUB_API_KEY` | 有对应应用权限和额度的 RunningHub API 密钥。 |
| `RUNNINGHUB_CALLBACK_ORIGIN` | RunningHub 能访问的本站 HTTPS 根地址，例如 `https://studio.example.com`。程序会拼接回调路径。 |

姓名登录适合受信任的团队环境。知道名单内姓名的人可以冒用该身份访问文件或使用生成额度。建议在外层设置团队访问控制。真实生成可能产生费用。

同一浏览器会保留登录，连续 30 天未使用后需重新输入姓名。打开工作台时会续期，长期开着的页面在操作时也会续期，后台轮询不续期。共用电脑请在用完后退出登录。文件仍保留 7 天。

服务端使用 Cloudflare Workers，需绑定 D1 数据库 `DB` 和 R2 存储桶 `BUCKET`，并按顺序应用 `drizzle/` 中的迁移。`wrangler.local.json` 仅供本地初始化。使用 Sites 部署时，将项目关联到自己的站点，再设置上述绑定和变量。切换域名时注意保留未完成任务的回调通路。

工作流 ID 和输入节点映射位于 [app/api/studio/route.ts](app/api/studio/route.ts)。通用版只把用户填写的补充提示词发给 `107.text`，留空时由工作流采用默认提示词。商汤版默认使用 9:16，和快速版一样只接收图片与音频。

## 检查

```sh
npm test
npm run typecheck
npm run build
npm run test:speed
```

`npm test` 使用内存 SQLite 和模拟的 RunningHub 响应，无需密钥。变速测试还需在 PATH 中安装 FFmpeg。音频处理组件的许可说明见 [public/audio-licenses.txt](public/audio-licenses.txt)。
