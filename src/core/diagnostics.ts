import os from 'node:os'
import path from 'node:path'
import { parseToml } from './toml'
import { RuntimeState, MIN_MISE_VERSION_FOR_CONFIG_EXPLAIN } from './runtime'
import type { ConfigProblem, WorkspaceInfo } from './types'
import { exists, isMiseConfigPath, readText } from './workspace'

type ConfigKeyExplanation = {
  key: string
  path: string[]
  line: number
  description: string | null
  deprecated: boolean
  known: boolean
  suggestion: string | null
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function findKeyName(lineText: string, name: string): { start: number; end: number } | undefined {
  const match = new RegExp(`(^|[\\s.{,\\[])(["']?)${escapeRegExp(name)}\\2(?=\\s*[=.\\]])`).exec(lineText)
  if (!match) return undefined
  const start = match.index + (match[1]?.length ?? 0) + (match[2]?.length ?? 0)
  return { start, end: start + name.length }
}

function deprecationAdvice(description: string | null): string | undefined {
  const text = description?.replace(/^\s*\[deprecated\]\s*/i, '').trim()
  if (!text) return undefined
  return text.match(/\bdeprecated\b[;:,.]?\s*(.+)$/i)?.[1]?.trim() ?? text
}

export async function configFileCandidates(runtime: RuntimeState, workspace: WorkspaceInfo): Promise<string[]> {
  const root = runtime.workspaces.localPath(workspace)
  const files = new Set<string>()
  try {
    for (const config of await runtime.configFiles(workspace)) files.add(path.resolve(config.path))
  } catch {
    // config ls may fail on a broken config
  }
  for (const name of [
    'mise.toml',
    '.mise.toml',
    'mise.local.toml',
    '.mise.local.toml',
    'mise/config.toml',
    'mise/config.local.toml',
    '.mise/config.toml',
    '.config/mise/config.toml',
    '.config/mise/config.local.toml',
  ]) {
    const candidate = path.join(root, name)
    if (await exists(candidate)) files.add(candidate)
  }
  return [...files].sort()
}

export async function findUnparsedConfigs(runtime: RuntimeState, workspace: WorkspaceInfo): Promise<string[]> {
  const files = await configFileCandidates(runtime, workspace)
  const unparsed: string[] = []
  for (const file of files) {
    if (!/\.toml$/i.test(file)) continue
    try {
      parseToml(await readText(file))
    } catch {
      unparsed.push(file)
    }
  }
  return unparsed
}

export async function findMisercFiles(rootDir: string): Promise<string[]> {
  const found = new Set<string>()
  const home = os.homedir()
  let current = path.resolve(rootDir)
  for (;;) {
    for (const name of ['.miserc.toml', '.miserc.local.toml', path.join('.config', 'miserc.toml')]) {
      const candidate = path.join(current, name)
      if (await exists(candidate)) found.add(candidate)
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  for (const name of ['miserc.toml', 'miserc.local.toml']) {
    const candidate = path.join(home, '.config', 'mise', name)
    if (await exists(candidate)) found.add(candidate)
  }
  return [...found]
}

export async function explainConfigProblems(runtime: RuntimeState, workspace: WorkspaceInfo): Promise<{
  configProblems: ConfigProblem[]
  unparsed: string[]
  supported: boolean
}> {
  const root = runtime.workspaces.localPath(workspace)
  const files = await configFileCandidates(runtime, workspace)
  const unparsed: string[] = []
  const problems: ConfigProblem[] = []
  const supported = await runtime.supports(workspace, MIN_MISE_VERSION_FOR_CONFIG_EXPLAIN)
  for (const file of files) {
    if (!/\.toml$/i.test(file)) continue
    let text: string
    try {
      text = await readText(file)
    } catch {
      continue
    }
    try {
      parseToml(text)
    } catch (error) {
      unparsed.push(file)
      // `mise config explain` still reads plain TOML only, so a parse error is ours to report.
      problems.push({
        path: file,
        key: '',
        kind: 'unparsed',
        line: 1,
        message: `Config file does not parse: ${error instanceof Error ? error.message : String(error)}`,
      })
      continue
    }
    if (!supported) continue
    try {
      const explanations = await runtime.execMiseJson<ConfigKeyExplanation[]>(
        workspace,
        ['config', 'explain', '--json', '--file', file],
        { setMiseEnv: false, cache: false }
      )
      const lines = text.split(/\r?\n/)
      for (const explanation of explanations ?? []) {
        if (explanation.known && !explanation.deprecated) continue
        const line = explanation.line - 1
        const lineText = lines[line] ?? ''
        const name = explanation.path.at(-1) ?? explanation.key
        const found = findKeyName(lineText, name)
        const suggestion = explanation.suggestion && explanation.suggestion !== '_' ? explanation.suggestion : undefined
        if (!explanation.known) {
          problems.push({
            path: file,
            key: explanation.key,
            kind: 'unknown',
            line: explanation.line,
            message: `mise does not read \`${explanation.key}\`.${suggestion ? ` Did you mean \`${suggestion}\`?` : ''}`,
            suggestion,
          })
        } else {
          const advice = deprecationAdvice(explanation.description)
          problems.push({
            path: file,
            key: explanation.key,
            kind: 'deprecated',
            line: explanation.line,
            message: `\`${explanation.key}\` is deprecated${advice ? `: ${advice}` : '.'}`,
          })
        }
        void found
      }
    } catch (error) {
      // A file mise refuses to load can still be explained; if even that fails, keep the parse result.
      runtime.log('warn', `config explain failed for ${file}: ${String(error)}`)
    }
  }
  return { configProblems: problems, unparsed, supported }
}
