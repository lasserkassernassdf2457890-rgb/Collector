# 安装和完成提示

将仓库根目录安装到用户技能目录下的 `collector`。使用 Codex 安装器时指定 `--repo lasserkassernassdf2457890-rgb/Collector --path . --name collector --method download`。

下载压缩包失败，或只拿到顶层文件时，改用 `git clone --depth 1 https://github.com/lasserkassernassdf2457890-rgb/Collector.git collector` 在新的临时目录完整检出。确认 `scripts/ego-xhs.mjs`、`references/quickstart.md`、`agents/openai.yaml` 和测试目录齐全，再将技能文件复制到安装位置，跳过 `.git`。文件不全时不要报告安装成功。

更新时先核对已有的 `collector` 或旧版 `video-batch-download-ego`。备份本地改动，在技能目录外验证新版后再切换，只保留一个 Collector 入口。保留用户数据，不动独立安装的 `video-batch-download`。

在安装后的技能目录检查 Node.js 20 以上、npm、FFmpeg、ffprobe 和 Ego 浏览器命令。缺少依赖时在已授权范围内安装。Windows 上若 PowerShell 限制 npm 脚本，使用 npm.cmd。只下载视频不需要安装转录模型。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/download.mjs --help
node --test
node scripts/setup.mjs
```

最后一个命令会在 Chromium 就绪后打印使用说明。请将 [开始采集](quickstart.md) 的两条示例分别放在可复制的代码块中，直接展示在给用户的安装完成回复里。不要只给终端日志或文档链接。告诉用户安装成功后下一轮即可使用。若有缺项，明确尚未就绪的功能，勿宣称全部可用。安装检查不触发采集。

随时可运行 `node scripts/usage.mjs` 单独查看示例，无需浏览器、登录或网络。
