# mise for Orca

这是一个为 [Orca](https://github.com/stablyai/orca) 打造的 [mise](https://mise.jdx.dev/)
（`mise-en-place`）与 [pitchfork](https://pitchfork.jdx.dev/) 插件，移植自
[hverlin/mise-vscode](https://github.com/hverlin/mise-vscode)（MIT）。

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
- **worker 启动并行化**：设置、存储和语言读取并行执行；从系统环境恢复 XDG/MISE 变量
  延迟到第一条 mise 命令前，不再阻塞插件激活。
- **命令缓存与去重**：并发的相同 mise 命令会共享结果；配置列表、信任状态、版本、设置
  和更新信息使用短 TTL 缓存，并在文件变化或执行操作后失效。
- **并行探测**：dashboard、任务配置/缓存/校验、环境变量与 monorepo 扫描、项目扫描、
  mise 目录和更新方式检测都会并行执行；更新方式直接读取 mise 的标记/说明文件，不再
  启动较慢的 `mise doctor`。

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

完整功能对照见 [FEATURE_MATRIX.md](./FEATURE_MATRIX.md)，英文说明见 [README.md](./README.md)。
