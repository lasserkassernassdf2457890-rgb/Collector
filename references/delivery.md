# 下载和验收

在技能安装目录运行命令，使用绝对路径。仅在已静音预览并确定可保存后，将非小红书的目标原帖按每行一个链接写入本地临时文本。下载并发最多两条。小红书跳过下面这条下载命令，改走 [Ego 适配器](ego.md)。

```sh
node scripts/download.mjs --input "<链接文件>" --output "<批次目录>" --no-transcribe --max-attempts 2 --download-concurrency 2
```

两种入口都使用本批次的 `download-summary.json`，只核验其中已完成项。核对作者、作品 ID、时长、分辨率和音轨。完整解码并抽帧检查实拍、画面质量和平台水印，优先与播放器实际画面一致的版本。若要求无水印，有明显水印或无法确认的作品不计入。仅陈述抽查结论。不要裁切或遮挡水印来冒充原片。

```sh
ffmpeg -v error -xerror -i "<视频文件>" -map 0:v:0 -map 0:a:0 -f null -
node scripts/agent-review.mjs reconcile --summary "<批次目录>/download-summary.json"
node scripts/agent-review.mjs finalize --summary "<批次目录>/download-summary.json"
node scripts/archive.mjs --summary "<批次目录>/download-summary.json" --dest "<交付子目录>" --history "<历史原件目录>"
```

若有不合格条目，在同一批次目录生成只保留合格 results 的单独清单传给 archive，保留原始记录。历史根目录应覆盖其他已交付组，不能包含临时下载或缓存。历史和本批散落多处时合并核对 ID 和哈希。无额外历史目录可省略 `--history`。

按归档后的实收计数，按组补位。将每轮归档产生的 CSV 与预览记录按作品 ID 关联，在批次目录汇总为「素材来源.csv」，已有同名文件时保留原文件并另存。核对每行对应的文件，在来源清单中补充平台、商品、类别、作者、原帖、作品 ID、发布日期、统计期、排名、销量、静音预览时间、可用镜头时段、文件路径和 SHA-256 等已知字段。失败记录保留可公开的原帖链接与原因，绝不分享临时参数、凭证、原始日志或浏览器状态。
