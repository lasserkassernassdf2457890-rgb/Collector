---
name: video-batch-download-ego
description: 用于电商视频素材采集、下载和查重。支持按关键词搜索小红书与抖音、从商品分组筛选带货视频与投放素材，以及从已有原帖链接归档。需要复用 Ego 登录页时使用本技能。
---

# 电商素材采集助手

## 安装和检查

从仓库根目录安装到用户技能目录，保留目录名 `video-batch-download-ego`。用 Codex 的安装器时指定 `--path . --name video-batch-download-ego`。在安装后的技能目录运行下列命令。检查 Node.js 20 以上、npm、FFmpeg 和 ffprobe。Windows 上若 PowerShell 限制 npm 脚本，使用 npm.cmd。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/setup.mjs
node scripts/download.mjs --help
node --test
```

浏览器采集另需可用的 Ego 浏览器和 `ego-browser` 命令。先运行 `ego-browser skill`，按本机指引操作。缺少依赖时说明具体缺项并在已授权范围内安装。请用户自行完成平台登录和验证，不收集密码、Cookie 或浏览器配置。安装验证只做环境与离线测试，不发起素材下载。仅下载视频无需安装转录模型。

## 选片

- 从用户指令确定平台、关键词或收藏分组、每组数量和目标目录。用用户指定的工作区，先确认页面静音，逐条预览。只收允许保存、主体相关且有可剪动态实拍的公开视频。跳过静图、轮播和无关画面。只给出原帖时按指定链接处理。
- 关键词搜索按每个平台分别计数。分组任务先在用户指定的选品平台核对分组全名、商品和店铺，按商品、类别分别处理主页带货视频和投放素材。记录原帖、作者和来源分组。仅限外部达人时排除商家及绑定账号。跳过额外付费分析和文案生成。
- 无其他指定时，定量按近 30 天本品销量降序，主页优先有销量。若日期和销量不限，主页不足先取消销量筛选，再按可选周期扩至 365 天。定量投放默认近 30 天，全部模式两类默认近 365 天。尊重用户给定的日期、数量和筛选条件。记录缺口与放宽项。
- 先从历史清单及已有文件收集同平台作品 ID，排除历史及本批重复。将临时工作目录与交付目录分开。保留作者、发布日期、统计期、排名、销量和可用时段等已知信息，缺失项留空。

## 下载

小红书优先用 Ego 已登录的原帖页面，按 [Ego 调用说明](references/ego.md) 运行本地适配器。不要修改地址栏参数。无法确认登录、作品、作者、视频或音轨时记录原因。遇到验证或权限限制暂停相应步骤。不要自动切换到匿名解析。

抖音和商品列表中的抖音作品使用原帖链接。取得用户已预览且可保存的原帖后，每行一个链接写入本地临时文本，调用原版下载入口。其他支持的平台也可用此入口。启动浏览器前确保静音，勿打开有声预览。

```sh
node scripts/download.mjs --input "<链接文件>" --output "<批次目录>" --no-transcribe --max-attempts 2
```

## 验收

只核对当批 `download-summary.json` 中已完成的条目，检查作品 ID、音轨、时长和分辨率，完整解码并抽帧确认画面及水印。抽查结论只描述看到的情况。若有不合格文件，在同一目录生成保留合格 results 的单独归档清单传给 archive，保留原始记录。

```sh
node scripts/agent-review.mjs reconcile --summary "<批次目录>/download-summary.json"
node scripts/agent-review.mjs finalize --summary "<批次目录>/download-summary.json"
node scripts/archive.mjs --summary "<批次目录>/download-summary.json" --dest "<交付目录>" --history "<历史原件目录>"
```

没有额外历史目录可省略 `--history`。交付和历史目录都应与临时工作区分开。按序号及作品 ID 命名，核对 SHA-256 和来源 CSV。按需在清单中补充选片信息。重复、失败和不合格均不计入实收，按原排序继续补位。合格文件不足时如实报告。只交付视频和去除临时参数的清单，不分享原始日志或签名链接。
