# Changelog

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
