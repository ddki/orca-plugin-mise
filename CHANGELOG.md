# Changelog

## 1.6.2

- Env masked values are now longer and clearly visible: non-revealed values show
  eight bullets (`••••••••`) in an outlined pill instead of a single faint middle
  dot, while clicking still reveals or hides the real value.

## 1.6.1

- Fix the Prune / Clear cache confirmation buttons rendering shorter than adjacent
  buttons: `ConfirmButton` now inherits the default button size unless an explicit
  size is requested (daemon reset and scan-folder removal keep their compact `xs`
  size). This matches the toolbar height in Tools and the cache action row in Tasks.
- Load mise lockfile status lazily only when the Lockfile section is expanded instead
  of automatically on every Tools tab load, avoiding the `mise.tools.lockfile timed out`
  error banner from slow lockfile probes.

## 1.6.0

- Restored icon **and** text labels on action buttons in Tools, Tasks and Env where
  text had been removed: New task, dependency graph, affected tasks, templates, task
  card Parameters/Details/Run, tool toolbar/card actions, and env toolbar actions.
- Added a unified **Check updates** button directly after the mise version badge in the
  panel header:
  - The update panel is hidden until the button is clicked (clicking also refreshes
    dashboard version data) and can be closed again.
  - The panel shows mise version status and update actions (package-manager update /
    how to update, changelog, ignore) plus a **Tool updates** section with
    Check tool updates / Check bumps and an actionable list of outdated tools
    (Upgrade / Bump / release notes).
  - Removed the always-visible mise update banner and the Tools-tab
    Check updates / Check bumps toolbar buttons; checking updates from the header
    panel still updates tool cards' **Update available** badge and update icon.
  - Added zh-CN translations and updated tests for the collapsed-by-default update
    panel and restored text buttons.

## 1.5.0

- UI refinements from the three annotated screenshots:
  - Tasks: New task is now an icon-only toolbar button with tooltip; task descriptions
    moved inline after the task name (`build 构建发布产物`); remaining toolbar actions
    stay icon-only with hover tooltips.
  - Tools: all toolbar actions (Add tool, Install all, Check updates, Check bumps,
    Prune) and tool-card actions are icon-only with tooltips. Card info now shows
    tool name, current version, and an **Update available: version** badge when
    updatable. Update icon appears only when installed and updatable; install icon
    appears only when missing; details and log icons always available. Removed the
    obsolete Available updates section because check-update/check-bump moved into the
    toolbar and update state is shown directly on cards.
  - Env: toolbar actions (Add variable, Show/Hide values, Apply to terminals,
    Terminal with mise env, Display PATH) moved into the main search row as icon-only
    buttons; env rows simplified to `NAME: ·` (click the dot to reveal/hide the value)
    with source/definition opening preserved; removed redundant row Details panels and
    hidden badges.
  - Added zh-CN translations and updated panel tests for icon-only actions, the new
    env row layout and tool update badges.

## 1.4.0

- Tasks tab refinements from the annotated UI review:
  - Moved dependency graph, affected tasks and templates into the main search
    toolbar as icon-only buttons with hover/focus tooltips.
  - Redesigned grouped task UI: cleaner collapsible group headers without duplicate
    full paths, and task cards no longer repeat the source filename when grouped by
    source (description stays below the task name).
  - Added a **Parameters** icon button to every task card. Clicking it fetches the
    task's usage spec and opens an inline parameter form supporting selects for
    choices, inputs for values, checkboxes for flags and extra arguments; required
    arguments are validated before running.
  - Details and Run actions on task cards are now icon-only with accessible
    tooltips. Details open an inline detail panel inside the task card (with close
    button, Open source, args, script, facts, cache controls and cache entries)
    instead of replacing the whole task list; Details can be toggled closed in place.
  - Added zh-CN translations and panel tests for inline details and parameter forms.

## 1.3.0

- Tools UX improvements from the annotated UI review:
  - Moved the available mise update notice to the top of the panel and made it a
    compact single-row banner.
  - Moved all bulk tool actions (`Add tool`, `Install all`, `Prune`, `Check updates`)
    into the main tools toolbar instead of a separate row.
  - Tool lists are now grouped by `mise.toml`/source file in collapsible sections,
    with a **Group by mise.toml** switch alongside the show-all switch.
  - Tool card primary actions (Install/Update) moved to the leading side of each row.
  - Install/upgrade/uninstall/prune/use/lock actions now run as background worker
    jobs: the clicked card shows a spinner while downloading, the list refreshes when
    finished, and a **View log** action opens a live log panel/expanded card with
    streamed output and status (no terminal required).
  - `Check updates` opens the Available updates section and runs `mise outdated`.
  - Added `mise.tools.jobStart` / `mise.tools.jobs` requests, streaming process
    output support, `mise.toolJob` panel events, and zh-CN translations for all new
    job/log/grouping strings.

## 1.2.0

- Major UI/UX overhaul guided by the `ui-ux-pro-max` design rules:
  - New compact panel header card with workspace badges, stable overview metrics
    (tools/tasks/env/daemons/bootstrap) that switch tabs, and notices shown at the top.
  - Unified card surfaces, search toolbars with icon refresh, clear primary/secondary
    action hierarchy, `EmptyState` recovery actions, skeleton loading blocks, and error
    callouts with Retry across tabs.
  - Tools: card list with status badges and quick Install, focused detail header,
    collapsible tool details, outdated updates as actionable cards, busy states, and
    inline confirmation for Uninstall, Remove from config and Prune.
  - Tasks: dependency graph, affected tasks and templates now open above the task list;
    required-argument validation before running; cache clear confirmation; task-info
    Retry; readable cache sizes and short source paths.
  - Env: row details expand inline under the selected variable instead of at the bottom
    of the page; cleaner row layout while keeping value reveal and source/line opens.
  - Daemons: card layout with lifecycle actions separated from secondary actions,
    summary badges, and shared reset confirmation.
  - Bootstrap, Projects and Settings: compact toolbars/status badges, search empty
    states, scan-folder removal confirmation, collapsible discovery help, diagnostics
    Retry, and fixed the Trust config files button to appear for untrusted configs.
  - Callouts use consistent tone icons; all new UI strings have Simplified Chinese
    translations.

## 1.1.3

- Remove the parent/OS environment scraping added in 1.1.2 so the plugin complies with
  issue #1: `discoverMiseEnvironment()` only uses `XDG_*`/`MISE_*` from the worker's own
  `process.env` again; no `/proc/<ppid>/environ`, `ps eww` or Windows registry reads.
- Add explicit `miseDataDir`, `miseConfigDir`, `miseCacheDir`, `miseStateDir` and
  `miseShimsDir` plugin settings (mapped to the corresponding `MISE_*` env vars) for
  users whose custom directories are filtered out of plugin workers. Settings changes
  reload the worker's mise environment and invalidate caches.
- Keep the task trust UX fixes from 1.1.2: untrusted-config explanation in the Tasks tab,
  **Trust and scan tasks** reloading the active tab, and task error messages with retry.

## 1.1.2

- Fix tasks/tools/env not being scanned when Orca's filtered worker environment lacks
  custom `XDG_*`/`MISE_*` directory variables: restore safe environment recovery for a
  fixed allowlist of only non-secret directory/path variables, with a new
  `recoverMiseDirectories` setting (default on). The worker now uses the same mise
  config, installs, cache, shims and trust database as the user's shell. Credential
  variables such as `MISE_GITHUB_TOKEN` are never read or stored.
- Tasks tab now explains when mise config files are untrusted and offers **Trust and
  scan tasks**; trusting reloads the active tab. Task listing errors are surfaced with
  a retry action instead of showing a misleading "No mise tasks found" empty state.

## 1.1.1

- Default `automaticallyTrustMiseConfigFiles` to `false` in the manifest and worker
  settings; untrusted config files now require explicit trust from the panel or
  `mise.reviewUntrustedConfig`.
- Remove environment scraping from `discoverMiseEnvironment()` (`/proc/<ppid>/environ`
  and `ps eww` on Linux/macOS, plus Windows registry reads); only the `XDG_*`/`MISE_*`
  variables the worker itself receives are used.
- Clarify unofficial community status in the plugin name, description, panel title and
  README; point manifest author/homepage/repository metadata at `ddki/orca-plugin-mise`
  and replace `assets/icon.png` with original artwork.

## 1.1.0

- Tasks tab UX overhaul: clearer task cards, a focused detail view with Back/Switch
  task, run/watch/cache actions at the top, argument/flag forms, run script, task
  facts, cache explanation/entries and clickable validation sources.
- Fix "Could not compute affected tasks: Cannot read properties of undefined (reading
  'map')": normalize partial/older mise affected JSON, show affected projects with
  reasons and workspace-root tasks, add Retry and cleaner error messages.
- Environment tab UX overhaul: masked values reveal/hide on click, source buttons jump
  to the defining file, show exact config line numbers, add Find definition fallback
  for tool-provided variables, and make details/copy of full values easier.
- Fix all "Open source/definition" actions in real Orca: `editor.open` now receives a
  workspace-relative path (absolute paths were rejected by Orca), with line numbers
  included in the open message and UI.
- Tools tab detail view is now focused with actions at the top; fix outdated-tools
  "loaded" state; ensure overview counts refresh after tab actions.

## 1.0.3

- Performance: split the fast dashboard (workspace/binary/version/trust/warnings) from
  the slower overview counts; load the active tab first and the counts afterwards.
- Parallelize worker startup and service probes (tasks env/docs/cache/validate, env
  monorepo, projects, settings dirs, dashboard reads) and coalesce concurrent mise
  commands with short-TTL caches for config lists, trust state, version, settings and
  update info.
- Detect mise updates from filesystem markers/instructions instead of spawning
  `mise doctor`; derive mise directories from XDG/MISE env without `mise doctor`.
- Fix background file watchers surviving worker deactivation.

## 1.0.2

- Do not assume WinGet for package-manager installs: read the packager's own
  `self_update_instructions` from `mise doctor` (WinGet, apt, dnf, COPR and
  packagers shipping an instructions file), keep path detection for Homebrew,
  Scoop and Chocolatey, and fall back to mise's update docs when unknown.
- Only stop mise MCP processes before updating on Windows, where they lock the
  executable.

## 1.0.1

- Fix the mise update button for package-manager installations: detect
  `self_update_available` from `mise doctor --json` and run the matching updater
  (`winget upgrade <id>`, `brew upgrade mise`, `scoop update mise`,
  `choco upgrade mise -y`) or open mise's update docs instead of running the failing
  `mise self-update -y`.
- Stop `mise mcp` server processes before updating so WinGet can replace the locked
  executable; find mise inside `WinGet\Packages` when Orca has a stale PATH.

## 1.0.0

- Initial Orca port of hverlin/mise-vscode 1.32.0.
- Tools, tasks, environments, daemons (mise + pitchfork), bootstrap, projects, mise
  settings, diagnostics, VS Code extension SDK configuration, MCP servers and syntax
  highlighting.
- All 80 mise-vscode commands and all 42 settings.
- Internationalization (English and Simplified Chinese) with automatic language matching
  (Orca/computer language) and a `language` setting / panel selector.
- Trusted-worker runtime with workspace mise binary approval, XDG/mise environment
  recovery, config file watching, agent environment hook, status bar items and
  background daemon/tool notifications.
