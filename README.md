# AriaNg

[![License](https://img.shields.io/github/license/SuperNG6/AriaNg.svg?style=flat)](https://github.com/SuperNG6/AriaNg/blob/master/LICENSE)
[![Latest Release](https://img.shields.io/github/release/SuperNG6/AriaNg.svg?style=flat)](https://github.com/SuperNG6/AriaNg/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/SuperNG6/AriaNg/release.yml?branch=master&style=flat)](https://github.com/SuperNG6/AriaNg/actions)

> 基于 [AriaNg](https://github.com/mayswind/AriaNg) 的增强版本——给 aria2 加上了**自动过滤 BT 小文件**等实用能力。

A modern web frontend for [aria2](https://github.com/aria2/aria2) — written in pure HTML & JavaScript, no compilers or runtime required. Just drop it on a web server and open it in any browser. Responsive layout works on desktop and mobile.

## ✨ 相对原版 AriaNg 的亮点

### SuperNG6 下载核心

连接 [SuperNG6/aria2](https://github.com/SuperNG6/aria2) 时，AriaNg 根据当前 RPC 返回的选项显示增强功能。普通 aria2 仍使用原有设置。Docker 用户如需在容器重启后保留全局默认值，请同步修改 `/config/aria2.conf`。

| 位置 | 可用功能 |
| --- | --- |
| HTTP/FTP/SFTP 设置 | 单服务器连接数可超过 16。要使用 32 路连接，同时将 `split` 设为 32。实际连接数受文件大小及服务器限制。 |
| 高级设置和新建任务 | 分片长度和最小分片大小支持 1 KiB 至 1 GiB，可填 `1K`、`256K`、`1M` 或字节数。BT 使用种子指定的分片长度。 |
| HTTP 设置 | 可以切换 HTTP 400、403、406 和其他错误重试，以及 Want-Digest 请求头。重试要求 `retry-wait` 大于 0，开启 `retry-on-unknown` 也会覆盖前三类错误。 |
| BitTorrent 设置和新建任务 | 未选文件可选择「保留文件」「完成后删除」「取消选择时立即清理」。自动和批量过滤尊重任务的清理模式。 |
| 新建任务 → 选项 → BitTorrent | 可单独设置 Tracker 代理地址、远端 DNS 和 UDP 中继。全局地址来自容器或配置文件，已有任务的代理只读。 |

**即时清理**只删除当前进程为该任务新建的未完成文件。已完成、原先存在和重启前创建的文件会保留。重新勾选会补回缺失的数据。保留同级 `.aria2.parts` 目录供校验、续传和做种。完成后删除模式则可能移除已有同名文件。即时清理只能在创建任务前选择，修改全局模式不改变已有任务。

Tracker 代理地址格式为 `socks5://192.168.1.1:7890`，使用容器能访问的地址。认证信息请放在核心配置文件中。仅 Tracker 请求使用该代理，Peer 仍然直连。关闭 UDP 中继会使 UDP Tracker 直连。

### 🎯 BT 小文件过滤

在新建任务页勾选过滤并填写整数阈值（1–102400 MB，默认 100 MB）。BT 任务同时包含大、小文件时，保留大于或等于阈值的文件；全部较小时保留全部。开启任务列表的文件列表后，也可批量过滤正在下载的 BT 任务，保留手动排除项。

- **支持原生过滤的 aria2** 会在 `aria2.getVersion` 的 `enabledFeatures` 中列出 `BitTorrent File Filter`。服务器受理后可以关闭页面。立即下载无需为了过滤而暂停，稍后下载会筛选后保持暂停。批量操作显示请求受理情况，实际选择可在文件列表查看。
- **旧核心** 仍需保持 AriaNg 页面打开。任务行的“过滤中”徽标显示处理阶段。在同一浏览器重新连接同一 RPC 可继续已保存的队列。升级核心后请刷新页面。
- **服务器默认值** 适用于关闭页面开关时的新任务。原生核心的 `bt-min-file-size=0` 默认关闭，`bt-min-file-size=100MB` 表示按 100 MB 过滤。1 MB 按 1024 × 1024 字节计算。页面开启时本次任务使用页面阈值。
- 原生过滤保留任务的清理模式。共享分片仍可能包含相邻文件的数据。详见[过滤说明](docs/prd/bt-small-file-filter.md)。

### 📂 主页文件列表(无需进详情)
开启后,**下载页的每个任务都能就地展开文件清单**,文件名、大小、进度一目了然——多目录任务还有**层次清晰的树状视图**。不用再逐个点进任务详情才能看文件,批量管理更高效。基础进度每秒刷新,完整文件详情按需精刷新、不被基础刷新抢占。

### 🌐 多语言支持
新增核心选项与清理提示已提供英文、简体中文、繁体中文、日文、捷克文、德文、西班牙文、法文、意大利文、波兰文和俄文。

### 🛠 继承自原版的全部能力
- 纯 HTML & JavaScript,零运行时依赖,丢服务器即用
- 响应式设计,桌面 / 移动通吃
- 任务按名称/大小/进度/剩余时间/速度等排序,文件、BT 节点可排序
- 任务搜索、重试、拖拽调序
- 按文件类型(视频/音频/图片/文档/应用/压缩包等)或后缀过滤
- 多目录任务的树状视图
- 全量 aria2 设置支持
- 下载/上传速度图表(全局与单任务)
- 深色主题、URL 命令行 API、下载完成通知
- 多 aria2 RPC 主机、设置导入导出
- 增量数据请求,低带宽占用

## 📸 截图

#### Desktop
![AriaNg](https://raw.githubusercontent.com/mayswind/AriaNg-WebSite/master/screenshots/desktop.png)
#### Mobile Device
![AriaNg](https://raw.githubusercontent.com/mayswind/AriaNg-WebSite/master/screenshots/mobile.png)

## 📦 安装

提供三种形态:**标准版**(部署到 web 服务器,按需加载)、**All-In-One 版**(本地用,单个 html 文件开箱即用)、[AriaNg Native](https://github.com/mayswind/AriaNg-Native)(免浏览器的本地客户端)。

#### 预构建版本
- 最新 Release:[https://github.com/SuperNG6/AriaNg/releases](https://github.com/SuperNG6/AriaNg/releases)
- 原版每日构建(标准版):[https://github.com/mayswind/AriaNg-DailyBuild/archive/master.zip](https://github.com/mayswind/AriaNg-DailyBuild/archive/master.zip)

#### 从源码构建
推荐使用 Node.js 24（与 GitHub Actions 发布环境一致）及 npm；Gulp 由项目依赖提供，无需全局安装。首次安装或锁文件变化后安装依赖：`npm ci`。上游合并约定与浏览器验收工具见[维护指南](docs/upstream-merge.md)。

##### 标准版
```bash
npm run build
```

##### All-In-One 版
```bash
npx gulp clean build-bundle
```

构建产物输出到 `dist/` 目录。

#### 使用提示
标准版按需异步加载语言资源,**不能直接用 `file://` 打开 `index.html`**。本地使用建议选 All-In-One 版,或部署到 web 容器,或用 [AriaNg Native](https://github.com/mayswind/AriaNg-Native)。

## 🚀 新功能上手指引
1. 打开 AriaNg → 新建任务页
2. 勾选「排除 BT 任务文件小于」,填入阈值(比如 `100` MB)
3. 粘贴磁力链接或种子,提交
4. 查看新建页的提示。原生核心提交成功即可关闭页面，旧核心请等“过滤中”徽标消失。

## 🌍 翻译
欢迎贡献翻译。所有翻译文件位于 `/src/langs/`,直接修改并提 PR 即可。新增语言:在 `/src/scripts/config/languages.js` 注册,复制 `/i18n/en.sample.txt` 到 `/src/langs/` 改名为语言代码即可开始。

当前已支持语言:

| Tag | Language | Tag | Language |
| --- | --- | --- | --- |
| cz-CZ | Čeština | ja-JP | 日本語 |
| de-DE | Deutsch | pl-PL | Polski |
| en | English | ru-RU | Русский |
| es | Español | zh-Hans | 简体中文 |
| fr-FR | Français | zh-Hant | 繁體中文 |
| it-IT | Italiano | | |

没看到你的语言?欢迎帮我们补上。

## 📚 文档
- [English](http://ariang.mayswind.net)
- [简体中文](http://ariang.mayswind.net/zh_Hans)
- [维护 PRD：任务列表内嵌文件列表](docs/prd/task-list-file-list.md)
- [维护 PRD：BT 小文件过滤（新建任务与正在下载的任务）](docs/prd/bt-small-file-filter.md)
- [维护 PRD：新建任务下载路径与路径历史](docs/prd/new-task-download-path.md)

## 🎬 Demo
[http://ariang.mayswind.net/latest](http://ariang.mayswind.net/latest)

## 🔌 第三方扩展
基于 AriaNg 的第三方应用可让你在更多场景/设备上使用,详见 [Third Party Extensions](http://ariang.mayswind.net/3rd-extensions.html)。

## 📄 License
[MIT](https://github.com/SuperNG6/AriaNg/blob/master/LICENSE) · Forked from [mayswind/AriaNg](https://github.com/mayswind/AriaNg)
