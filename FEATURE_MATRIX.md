# mise-vscode → Orca plugin feature matrix

Reference: [hverlin/mise-vscode](https://github.com/hverlin/mise-vscode) v1.32.0
(Open VSX `hverlin/mise-vscode`). This plugin keeps mise-vscode's domain behavior in a
trusted Orca worker and surfaces it through a components panel, commands, status bar,
hooks, events, MCP servers and syntaxes.

Legend: ✅ full; 🟡 adapted to Orca's plugin API (equivalent workflow in the panel or
commands); ⛔ not possible with Orca's current editor/plugin API (documented below).

## Tools

| mise-vscode capability | Orca plugin |
| --- | --- |
| List current project tools, all installed tools, global tools, inactive versions | ✅ Tools tab (Current / All installed switch) |
| Lazy tools shown as “installs on first use”, not missing | ✅ from TOML declarations + `mise tool --json` |
| Tool details: backend, description, versions, lazy/os options, install path, config source | ✅ Tools tab detail card |
| Registry search + tool descriptions, package registry prefixes (`npm:`, `cargo:`, `gem:`, `dotnet:`) | ✅ Add tool form (`mise search`, `mise registry --json`) |
| Remote version list (`mise ls-remote`) incl. community-plugin trust prompt | ✅ Add tool form |
| `mise use`, install, uninstall, remove from config, upgrade, prune, install all | ✅ Tools tab / commands (runs in Orca terminal) |
| Outdated checks and `--bump` | ✅ Tools tab “Available updates” |
| Tool website / repository link, release notes link | ✅ detail card / update rows |
| Copy install path / bin paths | 🟡 detail card shows paths; commands return text (Orca has no clipboard API) |
| Lockfile code lenses: in sync/out of sync, bump, upgrade format, create | 🟡 Tools tab “Lockfile” section runs `mise lock --dry-run --json`, `mise lock`, `--bump`, `--upgrade`; no inline editor lenses |
| Tool definitions from config / tool-versions / idiomatic files | ✅ Open config definition / Projects tab |
| Editor tool completions, hover, links, version decorations, outdated gutter | ⛔ no language-provider/decoration API in Orca plugins; panel + syntax highlighting instead |
| `mise.toml` TOML / tool stub / shebang syntax | 🟡 syntaxes for mise TOML files, `.tool-versions`, `.usage.kdl`; tool-stub-by-shebang detection unavailable |

## Tasks

| mise-vscode capability | Orca plugin |
| --- | --- |
| Discover tasks (`mise tasks ls --json --all`), aliases, monorepo tasks, hidden tasks toggle | ✅ Tasks tab |
| Group by project or source file, search | ✅ Tasks tab |
| Task info (`mise tasks info`), run script, description, deps, daemons, secrets, timeout | ✅ task detail |
| Run task from list, watch mode, args from usage spec (choices, defaults, help, flags), extra args | ✅ task detail argument form + Run/Watch |
| Task output cache: entries, size, explain key (`--dry-run --task-cache-explain-json`), run off cache, force run, clear cache | ✅ task detail |
| Create TOML task / file task with usage spec and description | ✅ New task form + commands with args |
| Task templates (`task_templates`, `extends`), template list | ✅ task detail + Templates section; `templateRefs` request |
| Task dependency graph and workspace project graph | 🟡 tree/list/table view (Orca has no graph canvas component) |
| Task validation (`mise tasks validate`) | 🟡 Tasks tab + Settings diagnostics + status/panel warnings (no editor Problems panel) |
| Monorepo `//path:task`, wildcard refs in dependency graph, grouping | ✅ |
| Affected tasks (`mise run --affected --affected-json '*'`) + base revision | ✅ Tasks tab “Affected tasks” |
| Project checks (`mise doctor project --json`) | ✅ Projects tab |
| VS Code task provider (`launch.json` `"type": "mise"`) | ⛔ Orca has no extension task provider API; use panel/commands or Orca automations |
| Code lenses, hover, completion, go-to-definition, find references, document symbols, snippets in TOML | ⛔ Orca editor has no plugin language providers; task forms + templates + syntax cover the data |

## Environment variables

| mise-vscode capability | Orca plugin |
| --- | --- |
| List `mise env --json-extended`: value, tool, source | ✅ Env tab |
| Hide/show all values, reveal selected value | ✅ Show values switch + detail |
| Open env definition in config/env file | ✅ Env tab row action / detail |
| PATH viewer | ✅ Display PATH |
| Monorepo project envs | ✅ Env tab project sections |
| Set env var (`mise set --file …`) | ✅ Add variable form / command |
| Auto-load env into editor/terminals | 🟡 `mise env --json` cached and injected into agents via `agent.launch.before`; open terminals updated on workspace change when enabled or via Env tab button; arbitrary Orca terminals cannot have env mutated by a plugin except by sending shell assignments |
| Warn that terminals are stale after env change | 🟡 Env tab refresh / apply action (no terminal badge API) |
| Load env into all extensions/processes (`updateEnvAutomatically`) | 🟡 applies to agent launches; other Orca processes are outside plugin control |

## Daemons (mise + pitchfork)

| mise-vscode capability | Orca plugin |
| --- | --- |
| List mise `[daemons]` (experimental + version gated), pitchfork project/global daemons, shared servers | ✅ Daemons tab |
| Status, PID/port/URL, errors, disabled, oneshot, cron schedule/next run | ✅ |
| Start/stop/restart daemon, logs terminal, open URL, open definition | ✅ |
| Groups (mise `[daemon_groups]`, pitchfork `[groups]`) with start/stop/restart | ✅ |
| Start/stop all project daemons, pitchfork TUI, web UI | ✅ |
| Preset data reveal/reset (with safety checks, stop/delete/start) | ✅ (Reveal shows the path; reset stops, deletes, starts) |
| Enable/disable daemon through pitchfork | ✅ for pitchfork/shared daemons |
| Auto start/stop with workspace (`auto = ["start"|"stop"]`) | ✅ `autoStartStopDaemons` joins/leaves pitchfork sessions on workspace changes |
| Daemon failure notifications + daemon status bar item | ✅ background polling (20 s) and notifications |
| Editor daemon hover/completion/code lenses, daemon TOML snippets | ⛔ no editor provider API; panel covers status/actions; syntax highlighting provided |

## Bootstrap

| mise-vscode capability | Orca plugin |
| --- | --- |
| `mise bootstrap status --json` with all sections: packages, repos, dotfiles/edits, shell activation, macOS defaults, command line tools, launchd, systemd, login shell, secrets, accounts, files, services, firewall, compose | ✅ Bootstrap tab |
| Pending counts, expand pending sections, filter pending entries | ✅ |
| Plan (`mise bootstrap plan`), dry run (`--dry-run`), run (`--yes`) with confirmation | ✅ (runs in Orca terminal) |
| Section code lens counts / entry go-to-definition / TOML snippets | ⛔ no editor code lens; rows link to `mise.toml`; syntax provided |

## Projects / configs

| mise-vscode capability | Orca plugin |
| --- | --- |
| Group configs into projects with tools and versions | ✅ Projects tab |
| Flat list of all config files, mark global/idiomatic | ✅ All config files section |
| `mise ls --all-sources` tool resolution | ✅ merged into config file tools |
| Scan additional folders (`mise projectScanDirectories`) | ✅ stored in plugin storage |
| Project overrides of global tools | ✅ |
| `mise doctor project` checks | ✅ Projects tab |
| Multi-root workspace folder selection | ✅ panel workspace selector across local workspaces |

## Settings / misc

| mise-vscode capability | Orca plugin |
| --- | --- |
| View `mise settings --all --json-extended` with value, source, description | ✅ Settings tab |
| Edit setting with `mise config set` | ✅ Settings tab edit form |
| `mise fmt`, `mise doctor`, `mise reshim`, `mise self-update` | ✅ commands / Settings / Tools |
| mise version check, update, changelog, ignore version | ✅ dashboard/Settings banner + `settings.ignoreVersion` |
| mise dirs (data/config/cache/state/shims) | ✅ Settings tab |
| Paranoid mode trust (`--show`, optional auto trust off by default, `editor.save.before` own edits) | ✅ panel banner + Tasks-tab trust prompt/rescan + `workspace.trust` + hook |
| Explicit mise data/config/cache/state/shims directory settings (no OS/parent env scraping) | ✅ plugin settings → `MISE_*` env |
| UI/UX design system (header metrics, card lists, skeletons, EmptyState actions, inline destructive confirms, error Retry, zh-CN) | ✅ panel + all 7 tabs |
| Background tool actions with streamed logs, tool grouping by config source, bulk toolbar | ✅ worker jobs + Tools tab |
| Task cards with icon actions, inline details/parameter forms, grouped UI cleanup | ✅ Tasks tab |
| Icon-only toolbars/actions with tooltips across Tasks/Tools/Env; compact env rows and tool update badges | ✅ |
| Icon+text action buttons restored; unified header update panel hidden until Check updates clicked | ✅ |
| Approval for a mise binary inside the workspace (content-hash bound) | ✅ panel approval, storage-backed |
| Logs output | ✅ plugin logs in Settings + `mise.openLogs` command |
| Multi-root markdown settings parity | ✅ all 42 settings present (arrays/objects as multiline strings) |
| Package-manager-aware mise updates | ✅ reads mise `self_update_instructions` (WinGet/apt/dnf/COPR/custom packagers) and path detection (Homebrew/Scoop/Chocolatey); runs the right update command or opens docs; stops locking mise MCP servers on Windows |
| Performance | ✅ fast dashboard split from deferred counts, parallel worker/service probes, command coalescing + short-TTL caches, fast filesystem updater detection, active-tab-first loading |
| Task/Env UX | ✅ focused task/tool detail views with top actions + back/switch; clickable masked env values; source definition opens workspace-relative file with line info; affected-task JSON tolerant + retry |
| Internationalization | ✅ English + Simplified Chinese (简体中文); default auto matches Orca/computer language; worker notifications/messages follow the same setting; switchable in Settings tab or `language` setting |

## VS Code extension configuration + snippets + MCP

| mise-vscode capability | Orca plugin |
| --- | --- |
| Configure supported VS Code extensions (Python, Go, Java, Ruff, Deno, Bun, Shellcheck, JS debug, PHP, Julia, Erlang, Dart, Flutter, Zig, SOPS, Ginkgo, Buf, Biome, Oxc, Bazel, Swift, Pkl, Hadolint, ty, shell-format, Lua, CMake, .NET, SonarLint) | ✅ Settings tab preview/apply writes `.vscode/settings.json`; same mapping, shims/symlinks, global-tool include, include/ignore lists, custom binary/folder extensions; symlinks created under configured folder |
| Run `mise reshim` before shim configuration | ✅ when writing configuration and shims are enabled |
| Remove previously managed settings when a tool/extension goes away | ✅ tracked managed keys per workspace |
| Tera/task/daemon snippets | 🟡 task forms cover TOML/file task templates; no editor snippet API |
| `mise mcp` and `pitchfork mcp` servers | ✅ manifest `contributes.mcpServers` (Orca exposes them under Settings → MCP servers) |

## Language / editor features not exposed by Orca's plugin API

Orca plugins can contribute syntax grammars and custom editors (HTML/TS frames), but not
language servers, completion/hover/definition providers, document symbols, code lenses,
diagnostics collections, snippets, or editor decorations for Orca's built-in text editor.
The following mise-vscode features are therefore represented in the panel and syntax
grammars instead of inline in the editor:

- TOML/Tera/task usage completion, hover, go-to-definition and find references
- task/tool/daemon/lockfile/bootstrap code lenses
- inline tool version and tool environment decorations, outdated gutter icons
- task template/daemon/usage variable go-to-definition
- `mise lsp` integration and Problems panel diagnostics
- editor snippets (`mise-task*`, `mise-daemon*`)
- TOML syntax injections for Tera, embedded shell scripts and `usage` KDL blocks
- shebang-based tool stub and script language detection

Syntax highlighting is contributed for mise config files, `.tool-versions` and
`.usage.kdl`.
