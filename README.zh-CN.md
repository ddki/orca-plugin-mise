# mise (Unofficial) for Orca

这是一个**非官方（Unofficial）社区插件**，为 [Orca](https://github.com/stablyai/orca)
提供 [mise](https://mise.jdx.dev/)（`mise-en-place`）与
[pitchfork](https://pitchfork.jdx.dev/) 支持，移植自
[hverlin/mise-vscode](https://github.com/hverlin/mise-vscode)（MIT），与 mise 官方项目
无关，也未获其背书。

## 功能

在 Orca 右侧边栏打开 **mise** 面板，包含 7 个标签页：

- **工具（Tools）**：当前/全局工具、lazy 工具、详情、注册表与包搜索、远程版本、
  `mise use`/安装/卸载/升级/清理、过期检查、`mise.lock` 状态与操作。
- **任务（Tasks）**：任务列表与隐藏任务、分组/搜索、任务详情、usage 参数表单、
  运行/监视/忽略缓存/强制运行、缓存说明与清理、创建 TOML/文件任务、任务模板、
  依赖图、项目图、任务校验、受影响任务。
- **环境（Env）**：变量列表与隐藏/显示、来源跳转、monorepo 项目变量、PATH、
  `mise set`、应用到已打开终端、使用 mise 环境的终端。
- **守护进程（Daemons）**：mise `[daemons]`、pitchfork 配置、分组、共享服务器、
  全局守护进程；启动/停止/重启、日志、打开 URL、重置数据、启用/禁用、TUI / Web UI。
- **Bootstrap**：各分区状态、待处理筛选、plan、dry-run、run。
- **项目（Projects）**：项目分组、配置文件、扫描目录、`mise doctor project` 检查。
- **设置（Settings）**：mise 设置查看/编辑、目录、doctor、fmt、版本更新、配置/任务诊断、
  工作区二进制审批、VS Code 扩展 SDK 配置、插件日志。

此外还提供全部 80 个 `Mise: …` 命令、状态栏项、2 个 MCP 服务器
（`mise mcp` / `pitchfork mcp`）、配置文件和任务目录监视、`agent.launch.before`
环境注入，以及 mise TOML / `.tool-versions` / `.usage.kdl` 语法高亮。

配置文件默认**不会**自动信任：面板会提示未信任的配置，只有点击“信任配置文件”或运行
`mise.reviewUntrustedConfig` 才会执行 `mise trust`。如确实需要在加载工作区时自动信任，
可在插件设置中显式开启 `automaticallyTrustMiseConfigFiles`。

任务标签页也会在任务为空且配置未信任时直接说明原因，并提供“信任并扫描任务”按钮；
信任后会立即重新扫描当前标签页，而不是只刷新概览。若 mise 命令因配置解析/信任失败，
任务页会显示清洗后的错误和重试按钮。

**环境与目录**：Orca 会过滤插件 worker 的环境变量。worker 只使用 `process.env` 中
由 Orca 传入的 `XDG_*` / `MISE_*` 变量，**不会抓取**父进程或操作系统环境
（`/proc/<ppid>/environ`、`ps eww`、Windows 注册表）。如果 Orca 没有把你的自定义
mise 目录传给插件，可在插件设置中显式填写 `miseDataDir`、`miseConfigDir`、
`miseCacheDir`、`miseStateDir`、`miseShimsDir`（分别映射到 `MISE_DATA_DIR`、
`MISE_CONFIG_DIR`、`MISE_CACHE_DIR`、`MISE_STATE_DIR`、`MISE_SHIMS_DIR`）。

## 国际化

- 默认 `language` 设置为 `auto`：面板跟随 Orca 界面语言（默认与电脑语言一致），
  并把检测到的语言同步给后台 worker；worker 在面板运行前使用系统/进程语言作为回退。
- 支持 **English** 和 **简体中文**，未知语言回退到英文。
- 可在面板 **设置 → 界面语言** 中切换，或修改插件设置 `language`（`auto`、`en`、`zh-CN`）。
- 面板、状态栏、通知和命令返回消息均已本地化；Orca 命令面板标题与插件清单中的设置标题
  属于静态清单文本，保持英文。
- **感知包管理器的 mise 更新**：采用与 mise 一致且快速的文件/环境探测：环境变量覆盖、
  `.disable-self-update` 标记、打包方提供的 `mise-self-update-instructions.toml`
  （apt、dnf、COPR 及自定义打包方），以及从可执行文件路径识别 WinGet、Homebrew、
  Scoop、Chocolatey。对应安装方式会执行其准确的更新命令（如 `winget upgrade jdx.mise`
  或 `sudo apt update && sudo apt install --only-upgrade mise`）；无法识别的安装方式只
  打开 mise 官方更新文档，不猜测命令；独立安装则使用 `mise self-update -y`。Windows
  上更新前会停止占用可执行文件的 mise MCP 服务进程。

### 性能优化

- **面板首屏更快**：第一次请求只返回工作区、mise 路径、版本、信任状态和警告；较慢的
  工具/任务/环境/守护进程计数会在当前标签页加载完成后再单独获取，避免阻塞首屏。
- **worker 启动并行化**：设置、存储和语言读取并行执行；从 worker 环境恢复 XDG/MISE 变量
  延迟到第一条 mise 命令前，不再阻塞插件激活。
- **命令缓存与去重**：并发的相同 mise 命令会共享结果；配置列表、信任状态、版本、设置
  和更新信息使用短 TTL 缓存，并在文件变化或执行操作后失效。
- **并行探测**：dashboard、任务配置/缓存/校验、环境变量与 monorepo 扫描、项目扫描、
  mise 目录和更新方式检测都会并行执行；更新方式直接读取 mise 的标记/说明文件，不再
  启动较慢的 `mise doctor`。

### 任务、环境与工具详情

- **任务**：任务以卡片分组显示；工具栏中的依赖图、受影响任务、模板使用带悬停提示的
  图标按钮。每张任务卡片提供图标按钮：**参数**（加载 usage 后展开参数表单，支持下拉
  选择、输入、开关和额外参数，并在运行前校验必填参数）、**详情**（在卡片内联展开详情
  面板，含运行/监视/缓存操作、参数、脚本、依赖与缓存条目）和**运行**；卡片不再重复
  分组标题中已有的来源文件名；任务描述内联显示在任务名称后（如 `build 构建发布产物`），
  工具栏和卡片操作均为图标按钮并带悬停提示。任务校验问题可直接打开对应配置源文件。“受影响任务”
  兼容旧版/不完整的 mise JSON，展示受影响项目及原因，出错时可重试。
- **环境变量**：点击打码值可单独显示/隐藏；点击来源按钮（如 `mise.toml:16`）会在
  Orca 编辑器中打开工作区相对路径文件，并在界面和打开提示中显示定义行号。工具提供的
  无来源变量支持“查找定义”，自动在 mise 配置文件中搜索。详情中可用代码视图查看完整值。
- **工具**：选择工具后进入专注详情页，安装/升级/卸载/打开配置等操作位于顶部，
  下方显示二进制路径，点击“返回工具列表”即可回到列表。工具列表按配置文件分组并
  可折叠，批量操作集中在工具栏；安装/升级/卸载/清理/添加/锁定等操作在后台任务中执行，
  卡片内显示转圈进度并在完成后自动刷新列表，点击“查看日志”可在日志面板或卡片内联
  区域实时查看命令输出与状态。
  工具页工具栏与卡片操作均为图标按钮并带悬停提示；卡片显示工具名称、当前版本与
  “可更新：版本号”标记，按状态显示更新/安装/详情/日志图标。已移除底部“可用更新”区，
  检查更新/Bump 合并到工具栏。环境页工具栏操作合并到搜索行并改为图标按钮，行内显示为
  `变量名: ·`，点击圆点显示/隐藏值，来源/定义跳转保留，移除了多余的详情面板。

### 界面设计与交互

- 面板顶部改为紧凑的工作区卡片，并提供可点击的概览指标（工具、任务、环境变量、
  守护进程、Bootstrap），点击即可切换标签页。
- mise 版本号后新增 **检查更新** 按钮，默认不显示更新面板；点击后展开统一更新面板，
  包含 mise 版本状态/更新操作，以及工具更新检查（检查工具更新/检查 Bump、可升级工具
  列表与 Upgrade/Bump）。
- 各标签页统一交互语言：搜索 + 图标刷新工具栏、主/次操作分层、卡片式列表、
  危险操作二次确认、骨架屏加载、带操作入口的空状态、带重试按钮的错误提示。
- 详情保持上下文：任务/工具进入专注详情视图；环境变量在当前行内联展开详情；
  任务依赖图、受影响任务和任务模板在任务列表上方打开，不再被长列表淹没。
- 仅使用 Orca 语义化主题组件与颜色 token，无硬编码颜色和 emoji 图标；新增文案均已
  提供简体中文翻译。

## 安装与开发

```sh
orca plugin validate .
orca plugin dev load .    # 首次按提示使用 --approve ap1-… 批准
```

```sh
npm install
npx tsc -p .
orca plugin test .
orca plugin check .
```

## 发布

1. 同步更新 `orca-plugin.json`、`package.json`、`package-lock.json` 中的 `version`，并在
   `CHANGELOG.md` 中添加对应版本的说明。
2. 提交并推送到 `master`。
3. 推送匹配的 semver 标签，例如：

   ```sh
   git tag -a v1.1.2 -m "v1.1.2"
   git push origin v1.1.2
   ```

[Release workflow](./.github/workflows/release.yml) 会在推送 `v*` 标签时校验标签与
清单/包/lockfile 版本一致，并使用 `CHANGELOG.md` 中对应版本的说明创建或更新 GitHub
Release，随后 Orca 插件目录索引器会抓取新版本重新审核。也可以在
**Actions → Release → Run workflow** 中手动选择一个已有标签运行。

完整功能对照见 [FEATURE_MATRIX.md](./FEATURE_MATRIX.md)，英文说明见 [README.md](./README.md)。
