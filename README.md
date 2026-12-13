# 电商素材采集助手

给 Codex 用的课程版 Skill。静音选片、下载、查重和按组补位都已写入技能。

## 安装

把下面这句话发给 Codex。安装完成后，聊天里会显示两条采集示例。

```text
帮我安装 https://github.com/lasserkassernassdf2457890-rgb/video-batch-download-ego ，按仓库的安装说明配置并验证环境。
```

安装时请按 [安装说明](references/install.md) 处理仓库根目录，完成后直接展示以下两种用法。

## 开始采集

把【】里的内容换成自己的，任选一句发给 Codex。

**按平台搜索**，每个平台分别计数。

```text
$video-batch-download-ego 抖音、小红书搜【关键词】，各【数量】条
```

**按收藏分组**，先在 Ego 打开收藏商品页。每款商品的主页带货和千川投放分别计数。

```text
$video-batch-download-ego 收藏组【分组名】，各【数量】条
```

只搜一个平台就只写一个。要指定保存位置，末尾加「存到【目录】」。未指定时沿用项目约定，否则存到下载目录下的「电商素材」。首次采集前在 Ego 登录相应平台。

请只保存有权使用的内容。基于 [video-batch-download](https://github.com/ljb1020/video-batch-download) 改编，遵循 [MIT 许可](LICENSE)。
