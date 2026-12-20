# Changelog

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
