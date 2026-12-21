# Third-party notices

This plugin is a port of [hverlin/mise-vscode](https://github.com/hverlin/mise-vscode),
licensed under the MIT License. This unofficial community plugin is not affiliated with
or endorsed by the mise project or hverlin/mise-vscode.

> Copyright 2025 Hugues Verlin
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this
> software and associated documentation files (the "Software"), to deal in the Software
> without restriction, including without limitation the rights to use, copy, modify,
> merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
> permit persons to whom the Software is furnished to do so, subject to the following
> conditions:
>
> The above copyright notice and this permission notice shall be included in all copies
> or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
> INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
> PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
> HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
> CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE
> OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Included assets

- `assets/icon.png` — original artwork for this unofficial community plugin.
- `syntaxes/tool-versions.json`,
  `syntaxes/tool-versions-language-configuration.json` — from hverlin/mise-vscode
  (MIT).
- `syntaxes/mise-toml.json`,
  `syntaxes/toml-language-configuration.json` — adapted from hverlin/mise-vscode's TOML
  grammar, itself adapted from Tombi (MIT, Copyright (c) 2024 tombi-toml). The license
  text is embedded in the grammar's `information_for_contributors`.
- `syntaxes/usage-kdl.json` — from hverlin/mise-vscode, extracted from
  [kdl-org/vscode-kdl](https://github.com/kdl-org/vscode-kdl) (MIT).

## Runtime

The plugin has no runtime npm dependencies. `typescript` and `@types/node` are
development-only dependencies for type-checking; Orca provides its own runtime and
transpiles TypeScript on load.
