# 上游合并与验收

## 当前基线

| 项目 | 当前值 |
| --- | --- |
| 上游 | `https://github.com/mayswind/AriaNg.git`，远端名 `upstream` |
| 已合并的上游版本 | `1.3.15` |
| 上游提交 | `56d44dc9e822a6f59aae13a542a0cab6cf292d30` |
| 本地上游标签 | `upstream-1.3.15` |
| 本地合并提交 | `143e252` |

每次合并后更新此表。合并提交一项记录最近一次上游合并，不随普通维护提交更新。

本仓库另有历史标签 `1.3.15`，指向本分支的旧提交；它不是上述上游基线。上游标签统一保存为 `upstream-<版本>`，不要强制覆盖已有标签。

## 冲突处理约定

| 范围 | 需要保留的行为 |
| --- | --- |
| `package.json`、`package-lock.json` | 保留本分支版本系列、测试命令和锁文件格式。正常合并不把分支版本降为上游版本；确有上游依赖变更时同步更新依赖及锁文件。 |
| `.github/workflows/release.yml` | 本分支发布入口，保留版本、翻译、归档和已有标签保护。上游 `build-release.yml` 仅在 `mayswind/AriaNg` 运行，避免两个工作流争用同一发布。 |
| `aria2RpcService`、`aria2TaskService`、`controllers/new.js` | 批量结果保留每项的 `success`、`data`、`context.task` 和输入顺序。部分失败时，仅旧核心将成功的 BT 候选加入浏览器过滤队列。原生核心直接在添加时接收阈值。全部失败不能跳转为提交成功。 |
| `ariaNgSettingService`、`aria2SettingService`、`directives/setting.js` | 保留连接配置快照、按 RPC 身份隔离路径历史、旧历史回退，以及异步提交绑定原连接的行为。1.3.15 合并沿用本分支的历史存储方案，而非再迁移一套存储。 |
| BT 过滤及任务文件列表 | 保留本分支功能；按 [BT 维护指南](../.claude/skills/bt-filter-dev/SKILL.md) 检查受影响契约。 |
| `README.md` | 保留本分支介绍、仓库及发布链接；同步适用的上游说明。 |

以上是行为约定，不是整文件保留本地的规则。逐段检查上游变化，不能用自动 `ours` 策略掩盖业务冲突。准备新发布时再按 [AGENTS.md](../AGENTS.md) 同步分支版本及发布资料。

## 合并步骤

先检查本地改动并保护用户已有工作。以下用未来版本 `1.3.16` 举例，执行时替换为目标版本：

```sh
git status --short
git fetch --no-tags upstream refs/tags/1.3.16:refs/tags/upstream-1.3.16
git show -s upstream-1.3.16
git log --oneline HEAD..upstream-1.3.16
git diff --stat HEAD...upstream-1.3.16
git merge --no-ff --no-commit upstream-1.3.16
```

解决文本冲突后，检查自动合并的业务交界处。尤其检查批量 RPC 的返回值与调用方、设置身份与持久化，以及新增工作流是否重复触发发布。

```sh
npm test
npm run test:browser
git diff --check
git diff --cached --check
git diff --name-only --diff-filter=U
```

最后一条应无输出。浏览器命令已按顺序执行两种 clean/build，包含 lint，无需再重复构建。按改动风险补充真实 aria2 集成；本地模拟验收不代表真实 aria2 或远端 GitHub Actions 已通过。记录结论、更新基线后完成合并提交，再用 `git merge-base --is-ancestor upstream-1.3.16 HEAD` 确认上游已纳入历史。

## 回归测试与浏览器工具

`npm test` 包含 [跨模块回归](../test/new-task-rpc-integration.test.js)。该套件使用真实新建任务控制器、任务服务、RPC 服务和过滤队列，只替换传输、存储、计时器及界面环境，覆盖混合任务部分失败、立即／稍后下载、延迟返回时的意图快照、关闭过滤、全部失败及传输错误。队列内容和持久化数据都要符合预期。

[浏览器脚本](../test/browser/upstream-merge.cjs) 使用 Playwright Chromium。浏览器工具独立安装，不改应用依赖和锁文件。例如：

```sh
npm install --prefix /tmp/ariang-browser-tools --no-package-lock playwright@1.62.1
/tmp/ariang-browser-tools/node_modules/.bin/playwright install chromium
export ARIANG_PLAYWRIGHT_MODULE=/tmp/ariang-browser-tools/node_modules/playwright
npm run test:browser
```

已有 Playwright 时将 `ARIANG_PLAYWRIGHT_MODULE` 指向它的模块目录；若项目自身可解析 `playwright`，可以省略该变量。已有 Chrome/Chromium 时也可用 `ARIANG_BROWSER_EXECUTABLE` 指定浏览器可执行文件，省去 Chromium 下载。浏览器工具需使用其支持的 Node.js 版本，推荐与 CI 一致的 Node.js 24。

`npm run test:browser` 顺序构建并检查标准版、All-In-One 版；运行后 `dist/` 是单文件版。两次构建会清理 `.tmp/` 和 `dist/`，运行前先确认没有需要保留的构建预览。单独检查已有构建可执行：

```sh
node test/browser/startup-cloak.cjs standard
node test/browser/upstream-merge.cjs standard
# 或在已构建 All-In-One 后：
node test/browser/startup-cloak.cjs bundle
node test/browser/upstream-merge.cjs bundle
```

每次 `npm test` 还检查静态首屏有条件的 BT 工具栏、Files、History 和 Search 已使用 CSS ng-cloak。浏览器测试分三个阶段：先在标准版延迟脚本请求、单文件版延迟内联脚本字节，验证 Angular 未启动时整组不可见且不占位置；再验证初始化后不同页面、不同 RPC 能力下正确显隐；最后验证自动及批量过滤等动态切换。375px 移动和桌面、明暗主题及同页实际刷新均检查。新增静态条件控件必须覆盖这三个阶段；首屏测试不是只等页面 loaded 的截图。

脚本检查构建结构，使用独立浏览器上下文、临时本地静态服务器和拦截的模拟 RPC，退出时关闭自身浏览器与服务器。它覆盖：

- 375px 明暗主题的新建任务与列表、横向溢出、触屏切换和选项只加载一次。
- 经真实浏览器传输的批量 RPC 结果，以及 MiB 容量单位。
- 当前 RPC 路径历史优先于其他连接和旧全局历史。
- 原生服务器的全局默认值提示、混合任务和批量受理结果，验证大写 MB、单次提交和无浏览器过滤队列。
- 旧版服务器的自动任务根／子 GID 与批量过滤徽章，以及停止后徽章清除。
- 中、法、英语言切换，单文件版离线切换且不请求语言文件。
- 快速跳转到下载列表时延后隐藏弹窗的旧关闭定时器，新的批量确认框仍必须可见；已有或正在打开的弹窗切换路由会关闭，隐藏弹窗不改变焦点。
- 新建任务选项页逐键输入字节值，0ms 延迟保存不会改写输入。

GitHub 的前端检查工作流在 PR 上运行，也由 Pages 和正式 Release 工作流调用。先用 `npm ci` 安装锁定依赖、运行源码测试（正式发布另校验全语言），再进行两种真实浏览器构建、首屏/初始化/交互验收。只有全部通过才上传两份经过测试的构建产物。Pages 只部署标准版，正式 Release 将同一份标准版及 AllInOne 分别归档，不重新构建、不绕过测试；部署或发布 job 依赖前端检查成功，不依赖配置了分支保护。Playwright 仍独立安装，不修改应用锁文件。真实 iOS Safari 和真实 aria2 核心不是此 CI 的覆盖范围。

截图与 JSON 报告写入 `test-results/upstream-merge/`，已由 Git 忽略，两种构建的报告互不覆盖。脚本断言或页面运行错误会令命令失败；截图仍需人工检查。脚本不连接个人 RPC，不操作真实下载。

## 真实 aria2 验收

模拟 RPC 无法证明 aria2 实际怎样解释请求。改动新建任务选项、路径、RPC 传输或任务排序时，用 `test/aria2/run.sh` 连接真实 aria2c 验收。它只需要 Docker：

```sh
# 将变量设为本次验收的真实镜像 digest 或本地镜像 ID
EXPECT_NATIVE=1 ARIA2_IMAGE="$NATIVE_ARIA2_IMAGE" test/aria2/run.sh
EXPECT_NATIVE=0 ARIA2_IMAGE="$LEGACY_ARIA2_IMAGE" test/aria2/run.sh
# 指定已提交的 AriaNg 版本作为对照
EXPECT_NATIVE=0 ARIA2_IMAGE="$LEGACY_ARIA2_IMAGE" test/aria2/run.sh 2.2.4
```

脚本启动三个一次性 aria2c 容器（必须通过 `ARIA2_IMAGE` 指定仓库 digest 或本地完整的 `sha256:` 镜像 ID）：A、B 是被测下载端，各自有密钥、全局下载目录和单独的工作目录；S 只负责做种。验收容器构建 AriaNg、提供测试文件和一个最小 HTTP tracker，并用 Chromium 像用户一样提交、切换 RPC 和拖动任务。每个场景都回读 aria2 的任务目录、队列顺序、文件选择和磁盘上的实际文件，不连外网，也不连接个人 RPC。退出时删除容器、网络和下载数据；报告写入 `test-results/aria2/<版本>.json` 和 `<版本>-bt.json`，任一场景失败时命令返回非零。

BT 场景现场生成多文件种子，由 S 做种。关闭 DHT 和本地发现，只通过本地 tracker 互相发现。覆盖本地种子、磁力和远程种子、立即和稍后下载、全部小文件、正在下载的任务、文件目录树及做种前后的磁盘状态。校验目标文件内容，按测试指定的清理模式检查未选文件。限速做种使任务在批量过滤和重复 InfoHash 场景中保持下载状态。

运行时明确指定 `EXPECT_NATIVE=1`（原生核心）或 `EXPECT_NATIVE=0`（旧核心），并核对 [三仓库联调记录](https://github.com/SuperNG6/aria2/blob/9a347b71ff403e948376b2f643dc34c8380fcd0b/doc/bt-file-filter-handoff.md) 后选择固定的 `ARIA2_IMAGE`。验收以实际 `aria2.getVersion` 含完整的 `BitTorrent File Filter` 标识为准，能力不符合预期或响应异常时直接失败，不能以另一条路径成功代替。BT 报告包含实际版本和能力。

- 原生核心场景先关闭唯一页面，再启动做种端提供磁力元数据。核心必须自行筛选并完成下载。批量请求获受理后也要关页核对文件。重复 InfoHash 由核心拒绝，既有任务的手动选择保持不变。
- 旧核心在页面关闭期间保持内容任务暂停，重新打开相同 RPC 后继续筛选。重复 InfoHash 沿用浏览器协调器的复用规则。

首次运行会构建本地镜像 `ariang-aria2-qa-runner:local`（Node 24 与 Chromium 系统依赖），并复用 `ariang-npm-cache`、`ariang-playwright` 两个 Docker 卷。不要在自定义 Docker 网络的容器里再执行 `playwright install --with-deps`，那里的 apt 可能因 DNS 只返回 IPv6 地址而挂起。

修复 bug 时同时对修复前的版本运行一次，确认对应场景在旧版本失败、新版本通过。Node 测试桩不模拟 Angular 子作用域和 `ngTrim`，只在测试桩中复现、却在真实浏览器或 aria2 中无法复现的问题，不应作为修复依据。
