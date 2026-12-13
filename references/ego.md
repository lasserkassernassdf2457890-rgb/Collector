# 在 Ego 中调用小红书适配器

使用已受控的专用标签页。先按 `ego-browser skill` 的说明取得页面，遵守该工作区的控制权和交还规则。以下片段在 Ego 的 Node.js 脚本中运行。把路径、页面和目标替换为本次实际值。使用新的空批次目录。

```js
const { pathToFileURL } = await import("node:url");
const { muteEgoPage, runWithEgo } = await import(
  pathToFileURL(技能安装绝对路径 + "/scripts/ego-xhs.mjs").href
);
await muteEgoPage(page);
// 先在这个受控页面搜索并逐条静音预览，保留选中的原帖信息。
const result = await runWithEgo({
  page,
  targets,     // 每项为 { id, url, author }
  output,      // 本次空目录的绝对路径
  historyIds,  // 已有笔记 ID 数组，没有时传 []
  ffmpegPath,  // FFmpeg 可执行文件绝对路径，环境能直接找到时可省略
});
console.log(result.exitCode, result.summary?.completed, result.skipped, result.needsUser);
```

完整链接取自打开笔记后的地址栏，路径为 `/explore/<24位笔记ID>`。保留原参数，只在本机处理。作者取页面昵称。每批少量处理，防止临时链接过期。适配器只使用对应笔记的播放器实际请求，支持单文件和音画分离。页面结构变化可能导致解析失败。视频播放进度有变化不能代替人工或视觉选片。

若返回 `needsUser`，按 Ego 指引暂停并交还页面。若返回空 summary，先核对 skipped 和登录状态，不要归档空批次。若只成功一部分，按实际成功数核对清单。确认所有批次结束后按 Ego 指引完成工作区交还。
