# mise (Unofficial) for Orca

This is an **unofficial community plugin** for [Orca](https://github.com/stablyai/orca)
that brings [mise](https://mise.jdx.dev/) (`mise-en-place`) and
[pitchfork](https://pitchfork.jdx.dev/) to your editor: tools, tasks, environment
variables, daemons, bootstrap status, projects, mise settings, VS Code extension SDK
configuration, MCP servers and syntax highlighting. It is not affiliated with or
endorsed by the mise project.

It is an Orca-native port of the [mise-vscode](https://github.com/hverlin/mise-vscode)
extension (MIT). The [feature matrix](./FEATURE_MATRIX.md) maps every capability of the
VS Code extension to what this plugin provides in Orca, and calls out the editor-only
features that Orca's plugin API cannot expose.

## Install and approve

From this folder:

```sh
orca plugin validate .
orca plugin dev load .
```

`orca plugin dev load .` prints an approval fingerprint; re-run with
`--approve ap1-…` to grant the plugin its declared access:

- run a trusted Node.js worker on the local machine (it invokes the local `mise` and
  `pitchfork` CLIs);
- read workspaces and terminals;
- open and focus terminals, open editor tabs;
- show desktop notifications;
- store the plugin's own data and settings.

The repository is also a normal Orca plugin folder: `orca plugin install <owner/repo>`
works after publishing to GitHub.

## What you get

Open the **mise** panel from Orca's right-sidebar activity bar. It has seven tabs:

| Tab | What it does |
| --- | --- |
| **Tools** | Current and global tools, lazy tools, tool details (backend, website, binaries, install path), registry search, remote versions, `mise use`, install, uninstall, upgrade, prune, outdated/bump checks and `mise.lock` status/update/bump/upgrade. |
| **Tasks** | Tasks grouped by project or source, hidden tasks, search, task details and run script, usage-spec argument prompts (choices, defaults, help, flags), run/watch/force/no-cache, output cache entries, explain/clear cache, create TOML and file tasks, task templates, dependency graph and workspace project graph, task validation and affected tasks. |
| **Env** | `mise env` variables with values shown or masked, source/tool/project, open definition, monorepo project variables, PATH viewer, add variables with `mise set`, apply env to open terminals, and a terminal running under `mise exec`. |
| **Daemons** | mise `[daemons]`, `pitchfork.toml` daemons, groups, shared servers and global daemons; start/stop/restart, logs, open URL, reveal data path, reset preset data, enable/disable, pitchfork TUI and web UI. |
| **Bootstrap** | `mise bootstrap status` sections (packages, repos, dotfiles, shell activation, OS defaults, launchd, systemd, login shell, secrets, accounts, files, services, firewall, compose), pending filter, plan, dry-run and run with confirmation. |
| **Projects** | Projects grouped from loaded configs, `mise ls --all-sources`, idiomatic version files and scan folders; tools per project, config file list, open configs and `mise doctor project` checks. |
| **Settings** | mise settings with source/description and `mise config set` editing, mise directories, `mise doctor`, `mise fmt`, version update banner, workspace binary approval, config/task diagnostics, plugin logs and VS Code-compatible extension SDK configuration. |

The panel is backed by 49 typed worker requests and the same 80 commands as
mise-vscode. The status bar shows the mise version, update/missing-binary warnings and
running/failed daemon counts.

## Orca-specific integration

- **Local workspaces.** mise runs in the plugin's trusted worker on the local machine.
  The panel lets you pick any workspace Orca lists locally; SSH/WSL-hosted workspaces are
  shown but cannot run local mise commands.
- **Environment recovery.** Orca withholds most of its own environment from plugin
  workers. The worker only uses the `XDG_*` and `MISE_*` variables it receives in
  `process.env` and **never scrapes** the parent process or OS environment
  (`/proc/<ppid>/environ`, `ps eww`, Windows registry). If Orca does not pass your
  custom mise directories to plugins, set them explicitly in the plugin settings:
  `miseDataDir`, `miseConfigDir`, `miseCacheDir`, `miseStateDir` and `miseShimsDir`
  (mapped to `MISE_DATA_DIR`, `MISE_CONFIG_DIR`, `MISE_CACHE_DIR`, `MISE_STATE_DIR`
  and `MISE_SHIMS_DIR`). `miseEnv` sets `MISE_ENV` for mise commands.
- **Automatic agent environment.** When `updateEnvAutomatically` is on, the plugin uses
  the `agent.launch.before` hook to add cached `mise env --json` values to agent launches.
- **Terminal environment.** `updateOpenTerminalsEnvAutomatically` applies env assignments
  to open terminals when the workspace changes; the **Env** tab has an explicit **Apply
  to open terminals** action. Other terminals opened by Orca itself cannot have their
  environment changed by a plugin — run `mise activate`, or open a terminal from the Env
  tab (`mise exec -- <shell>`).
- **Config change reloads.** The worker watches mise config files, `.tool-versions`,
  `.miserc*`, env files and file-task folders, and reloads panels/status on changes.
- **Trust.** Config files are not auto-trusted by default. When mise reports untrusted
  configs, the panel shows a **Trust config files** banner and the Tasks tab explains
  that tasks from those files are hidden with a **Trust and scan tasks** button; trusting
  them is an explicit action and rescans the active tab. It is also available through
  `mise.reviewUntrustedConfig`. Set
  `automaticallyTrustMiseConfigFiles` to `true` only if you want workspace loads to run
  `mise trust` automatically (paranoid mode still requires explicit trust).
  `editor.save.before` can re-trust your own saves in paranoid mode when both
  `automaticallyTrustMiseConfigFiles` and `trustOwnEditsInParanoidMode` are on.
- **Workspace binary safety.** A `binPath` that resolves inside the workspace is never
  executed until approved in the panel (unless `skipWorkspaceBinaryApproval` is on).
  Approvals are bound to the binary's content hash.
- **MCP servers.** The manifest contributes `mise mcp` and `pitchfork mcp` to Orca's
  **Settings → MCP servers → From plugins**, where you choose the agents and workspaces
  that get them. `mise mcp` exposes project environment values (secrets included) and can
  run tasks, so enable it only for projects and agents you trust.

- **Syntax highlighting.** The plugin contributes grammars for mise TOML files
  (`mise.toml`, `.mise.toml`, `mise.local.toml`, env/platform variants, `mise.lock`,
  `pitchfork.toml`), `.tool-versions` and `.usage.kdl`.
- **Internationalization.** The panel, status bar, notifications and command messages
  are localized in English and Simplified Chinese (简体中文). The default `language`
  setting is `auto`: the panel follows Orca's UI language (which by default matches your
  computer language) and passes that locale to the worker, so both stay in sync; the
  worker falls back to the OS/process locale when the panel has not run yet. Change it
  in the panel's **Settings → Interface language** selector or the plugin's `language`
  setting (`auto`, `en`, `zh-CN`). Unknown locales fall back to English. Orca's own
  command-palette titles and manifest setting titles are static manifest data, so those
  remain in English; all runtime UI and messages follow the language setting.
- **Package-manager-aware mise updates.** The plugin mirrors mise's own cheap update
  checks: env overrides, `.disable-self-update` markers and packager-shipped
  `mise-self-update-instructions.toml` files (used by apt, dnf, COPR and custom
  packagers), plus WinGet/Homebrew/Scoop/Chocolatey detection from the binary path.
  Those installs run their exact update command (for example `winget upgrade jdx.mise` or
  `sudo apt update && sudo apt install --only-upgrade mise`); anything unknown opens
  mise's update documentation instead of guessing. Standalone installs use
  `mise self-update -y`. On Windows, locking mise MCP server processes are stopped first
  so the package manager can replace the binary.

### Performance

- **Fast panel paint.** The panel's first request returns only the workspace, binary,
  version, trust state and warning data. Slow overview counts are fetched separately
  after the active tab has loaded, so the panel and the tab data appear sooner.
- **Parallel worker startup.** Settings, storage and locale reads run together, and
  recovering XDG/MISE variables from the worker environment is deferred until the first
  mise command instead of blocking activation.
- **Shared command cache.** Concurrent identical mise calls are coalesced, and config
  lists, trust state, mise version, settings and update information use short-lived
  caches that are cleared when files change or actions run.
- **Ready-list checks are parallel.** Dashboard probes, task config/docs/cache/validate,
  env and monorepo scans, projects scanning, mise directories and updater detection all
  run their independent commands together. Update detection reads mise's marker and
  instructions files directly rather than spawning `mise doctor`.

### Task, environment and tool details

- **Tasks.** Tasks are shown as cards grouped by project or source. Selecting
  the icon-only **Details** button opens an inline detail panel inside the card with
  run/watch/cache actions, arguments and flags, the run script, dependency/cache facts
  and cache entries. Task cards also have an icon-only **Parameters** button that
  loads the usage spec and opens a compact parameter form (selects, inputs, flag
  checkboxes, extra arguments) with required-argument validation, plus an icon-only
  **Run** button. Toolbar icon buttons (dependency graph, affected tasks, templates)
  show tooltips on hover/focus; task descriptions appear inline after the task name.
  Validation issues link back to the defining source.
  **Affected tasks** tolerates partial/older mise JSON, lists affected projects with
  reasons, and offers Retry on errors.
- **Environment.** Click a masked value to reveal it individually; click the source
  file button (e.g. `mise.toml:16`) to open the workspace-relative file in Orca's
  editor, with the matching definition line shown in the UI and open message. Tool
  variables without a source offer **Find definition**, which searches mise config
  files. Details show the full value in a code view.
- **Tools.** Selecting a tool opens a focused detail view with install/upgrade/
  uninstall/open-config actions at the top and binary paths below; **Back to tools**
  returns to the list. Tools are grouped by their config file in collapsible sections,
  with bulk actions in the toolbar. Install/upgrade/uninstall/prune/use/lock actions run
  as background jobs with an in-row spinner, automatic list refresh, and a **View log**
  action that streams command output in a dismissible log panel or inline card.
  Toolbar actions are icon-only with tooltips; cards show the current version and an
  **Update available** badge, with update/install/details/log icon buttons shown
  according to tool state.

### Interface design

- The panel opens with a compact workspace card and clickable overview metrics
  (tools, tasks, env vars, daemons, bootstrap) that switch tabs directly.
- A **Check updates** button sits right after the mise version badge; the update panel
  stays hidden until clicked. It shows mise version/update actions and a **Tool
  updates** section (check updates/bumps, outdated tool list with Upgrade/Bump).
- Tabs share one visual language: search + icon refresh toolbars, primary and secondary
  action rows, card-style lists, inline confirmation for destructive actions, skeleton
  loading states, actionable empty states, and error callouts with Retry.
- Details stay in context: tool/task details open as focused views, environment details
  expand inline under the selected variable, and task graph/affected/template panels
  open above the task list.
- All surfaces use Orca's semantic theme tokens and components (no hardcoded colors or
  emoji icons); new UI copy is localized in English and Simplified Chinese.

## Commands

All 80 mise-vscode command palette entries are registered under their original names
(`Mise: …`). Actions that need a picker or form live in the panel; commands accept
arguments when called programmatically (for example through
`orca plugin dev request` or a development script). For example:

```sh
orca plugin dev request . mise.tasks.run --data '{"name":"build","args":["--release"]}'
orca plugin dev request . mise.tools.action --data '{"action":"use","tool":"node","version":"24"}'
orca plugin dev request . mise.env.list --data '{"includeMonorepo":true}'
```

Because Orca's plugin host has no clipboard API, `Copy …` commands return the text
(shown/captured by the caller) instead of writing the OS clipboard.

## Settings

All 42 mise-vscode settings are present under the plugin's settings in Orca with the same
defaults, except `automaticallyTrustMiseConfigFiles`, which defaults to `false` in this
plugin so repositories are not trusted without confirmation, plus the plugin's own
`language` setting (`auto`, `en`, `zh-CN`; default `auto`). Orca settings only support
string/number/integer/boolean controls, so array/object settings use a multiline
representation:

- `configureExtensionsAutomaticallyIgnoreList` / `…IncludeList`: one extension ID per
  line (or `all`).
- `customBinaryExtensions` / `customFolderExtensions`: JSON array (same fields as
  mise-vscode).
- `mcpServers`: one server name per line.

Settings that only affect VS Code's built-in editor (decorations, code lenses, document
links, symbols, snippets, LSP, Tera completion) are kept for parity and documented as
such; their Orca equivalents are the panel tabs, diagnostics, task forms and syntax
grammars.

## Development

No build step: Orca transpiles `.ts`/`.tsx` on load.

```sh
npm install                 # TypeScript + Node types for typechecking only
npx tsc -p .                # type-check worker, panel, tests
orca plugin test .          # unit + worker + panel tests
orca plugin check .         # render the panel scenarios
orca plugin validate .      # strict manifest / file checks
orca plugin dev watch .     # load this folder into Orca and stream logs/reloads
```

Source layout:

- `src/worker.ts` — activation, requests, commands, events, hooks, status bar, polling,
  file watcher.
- `src/core/*` — mise CLI runtime, TOML reader, task/env/tool/daemon/bootstrap/project
  services, VS Code extension configuration, diagnostics, terminal helpers.
- `src/panel.tsx`, `src/ui/*` — components panel and tabs.
- `src/protocol.ts` — typed panel ↔ worker contract.
- `syntaxes/`, `assets/` — grammars and icon.

### Releasing

1. Bump `version` in `orca-plugin.json`, `package.json` and `package-lock.json` together,
   and add the matching section to `CHANGELOG.md`.
2. Commit and push the change to `master`.
3. Push a matching semver tag, for example:

   ```sh
   git tag -a v1.1.2 -m "v1.1.2"
   git push origin v1.1.2
   ```

The [Release workflow](./.github/workflows/release.yml) runs on `v*` tags (and can be
run manually from **Actions → Release → Run workflow** with an existing tag). It verifies
that the tag matches the manifest/package/lockfile versions and creates or updates the
GitHub Release with the matching `CHANGELOG.md` notes. The Orca plugin directory indexer
then picks up the new release for review.

### Adding a language

Catalogs are plain TypeScript maps from the English source text (or a template with
`{placeholders}`) to the translated text:

1. Add the locale code to `Locale` and `SUPPORTED_LANGUAGES` in `src/i18n.ts`.
2. Create `src/i18n-<locale>.ts` exporting the catalog, and merge it in `translate`,
   `translateString`, and `translatePlural`.
3. Add the locale to the `language` setting's `enum`/`enumLabels` in `orca-plugin.json`
   and the selector list follows `SUPPORTED_LANGUAGES`.

Unknown keys and unknown locales fall back to English, so a partial catalog is safe.

## License and attribution

MIT. Ported from [hverlin/mise-vscode](https://github.com/hverlin/mise-vscode) (MIT,
Copyright 2025 Hugues Verlin). Syntax grammars include work from Tombi and
[kdl-org/vscode-kdl](https://github.com/kdl-org/vscode-kdl); see
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
