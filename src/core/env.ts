import path from 'node:path'
import type { RuntimeState } from './runtime'
import { findUnparsedConfigs } from './diagnostics'
import { formatCommand } from './process'
import { interactiveShell, openTerminal, shellAssignments, type TerminalHandle } from './terminal'
import type { EnvView, WorkspaceInfo } from './types'
import { displayPath, expandPath, readText } from './workspace'

type EnvJsonEntry = { value?: string; source?: string; tool?: string }

export function findEnvVarLine(text: string, name: string): number | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(^|[\\s,{])["']?${escaped}["']?\\s*=`)
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index] ?? '')) return index + 1
  }
  return undefined
}

async function attachEnvLines(envs: EnvView[]): Promise<void> {
  const bySource = new Map<string, EnvView[]>()
  for (const env of envs) {
    if (!env.source) continue
    const list = bySource.get(env.source) ?? []
    list.push(env)
    bySource.set(env.source, list)
  }
  await Promise.all(
    [...bySource].map(async ([source, list]) => {
      try {
        const text = await readText(expandPath(source))
        for (const env of list) {
          const line = findEnvVarLine(text, env.name)
          if (line) env.line = line
        }
      } catch {
        // the source may be generated or unreadable; opening the file still works
      }
    })
  )
}

function asEnvList(raw: Record<string, EnvJsonEntry | string>, root: string, projectRoot?: string): EnvView[] {
  return Object.entries(raw ?? {}).map(([name, entry]) => {
    const value = typeof entry === 'string' ? entry : entry?.value ?? ''
    const source = typeof entry === 'object' && entry?.source ? entry.source : undefined
    return {
      name,
      value,
      source: source || undefined,
      tool: typeof entry === 'object' ? entry.tool || undefined : undefined,
      projectRoot,
      projectLabel: projectRoot ? displayPath(projectRoot, root) || '.' : undefined,
    }
  })
}

async function envWithInfo(runtime: RuntimeState, workspace: WorkspaceInfo, projectRoot?: string): Promise<EnvView[]> {
  const root = runtime.workspaces.localPath(workspace)
  const args = [...(projectRoot ? ['-C', projectRoot] : []), 'env', '--json-extended']
  try {
    const raw = await runtime.execMiseJson<Record<string, EnvJsonEntry>>(workspace, args)
    return asEnvList(raw, root, projectRoot)
  } catch (error) {
    runtime.log('warn', `env --json-extended failed: ${String(error)}`)
    try {
      const raw = await runtime.execMiseJson<Record<string, string>>(workspace, [...(projectRoot ? ['-C', projectRoot] : []), 'env', '--json'])
      return asEnvList(raw, root, projectRoot)
    } catch {
      return []
    }
  }
}

export class EnvService {
  constructor(
    private readonly runtime: RuntimeState,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: WorkspaceInfo | null; root: string }>
  ) {}

  private async context(workspaceId?: string) {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return { workspace, root }
  }

  async list(workspaceId?: string, includeMonorepo = true, options: { includeUnparsed?: boolean } = {}): Promise<{
    envs: EnvView[]
    pathValue?: string
    unparsed: string[]
    projects?: Array<{ root: string; label: string; envs: EnvView[] }>
  }> {
    const { workspace, root } = await this.context(workspaceId)
    const rootEnvsPromise = envWithInfo(this.runtime, workspace)
    const unparsedPromise = options.includeUnparsed === false
      ? Promise.resolve([] as string[])
      : findUnparsedConfigs(this.runtime, workspace).catch(() => [] as string[])
    const tasksPromise = includeMonorepo && this.runtime.settings.boolean('resolveMonorepoProjectConfigs')
      ? this.runtime
          .execMiseJson<Array<{ name?: string }>>(workspace, ['tasks', 'ls', '--json', '--hidden', '--all'], { cache: true })
          .catch(() => [] as Array<{ name?: string }>)
      : Promise.resolve([] as Array<{ name?: string }>)
    const [rootEnvs, tasks, unparsed] = await Promise.all([rootEnvsPromise, tasksPromise, unparsedPromise])
    const envs = [...rootEnvs]
    const projects: Array<{ root: string; label: string; envs: EnvView[] }> = []
    if (includeMonorepo && this.runtime.settings.boolean('resolveMonorepoProjectConfigs')) {
      try {
        const roots = new Set<string>()
        for (const task of tasks ?? []) {
          if (typeof task.name !== 'string' || !task.name.startsWith('//')) continue
          const colon = task.name.indexOf(':')
          const configRoot = task.name.slice(2, colon === -1 ? undefined : colon)
          if (configRoot) roots.add(path.join(root, configRoot))
        }
        const projectRoots = [...roots].slice(0, 20)
        const projectResults = new Array<EnvView[]>(projectRoots.length)
        let nextRoot = 0
        await Promise.all(
          Array.from({ length: Math.min(4, projectRoots.length) }, async () => {
            for (;;) {
              const index = nextRoot++
              const projectRoot = projectRoots[index]
              if (!projectRoot) break
              projectResults[index] = await envWithInfo(this.runtime, workspace, projectRoot)
            }
          })
        )
        for (let index = 0; index < projectRoots.length; index += 1) {
          const projectRoot = projectRoots[index] as string
          const projectEnvs = (projectResults[index] ?? []).filter((env) => env.source && path.resolve(env.source).startsWith(path.resolve(projectRoot)))
          if (projectEnvs.length) {
            projects.push({ root: projectRoot, label: displayPath(projectRoot, root) || '.', envs: projectEnvs })
            const seen = new Set(envs.map((env) => `${env.name}|${env.value}|${env.source ?? ''}`))
            for (const env of projectEnvs) {
              const key = `${env.name}|${env.value}|${env.source ?? ''}`
              if (!seen.has(key)) {
                seen.add(key)
                envs.push(env)
              }
            }
          }
        }
      } catch {
        // monorepo env resolution is optional
      }
    }
    const pathValue = envs.find((env) => env.name.toLowerCase() === 'path')?.value
    await attachEnvLines([...envs, ...projects.flatMap((project) => project.envs)])
    return { envs, pathValue, unparsed, projects: projects.length ? projects : undefined }
  }

  async buildSetCommand(workspaceId: string | undefined, input: { file?: string; name: string; value: string }): Promise<{ workspace: WorkspaceInfo; args: string[]; command: string }> {
    const { workspace, root } = await this.context(workspaceId)
    const name = input.name.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('Environment variable names may contain letters, digits and underscores only')
    const file = input.file ? path.resolve(root, input.file) : path.join(root, 'mise.toml')
    const args = ['set', '--file', file, `${name}=${input.value}`]
    const binary = this.runtime.binaryInfo(workspace)
    return { workspace, args, command: formatCommand(binary.path ?? 'mise', args) }
  }

  async applyToTerminals(workspaceId?: string): Promise<{ updated: number; message: string }> {
    const { workspace, root } = await this.context(workspaceId)
    const includePath = this.runtime.settings.boolean('updateEnvAutomaticallyIncludePath')
    let envs: EnvView[]
    try {
      const raw = await this.runtime.execMiseJson<Record<string, string>>(workspace, ['env', '--json'], { cache: false })
      envs = Object.entries(raw ?? {}).map(([name, value]) => ({ name, value: String(value) }))
    } catch (error) {
      return { updated: 0, message: `Could not read mise env: ${error instanceof Error ? error.message : String(error)}` }
    }
    const env: Record<string, string> = {}
    for (const item of envs) {
      if (!includePath && item.name.toLowerCase() === 'path') continue
      env[item.name] = item.value
    }
    const text = shellAssignments(env, includePath)
    if (!text) return { updated: 0, message: 'mise defines no environment variables to apply' }
    const terminalIds = await this.terminalIds(workspace)
    if (!terminalIds.length) return { updated: 0, message: 'No open terminal in this workspace' }
    if (!this.runtime.orca.host.has('terminal.sendText')) {
      return { updated: 0, message: 'This Orca version cannot send text to terminals' }
    }
    let updated = 0
    for (const terminalId of terminalIds) {
      try {
        await this.runtime.orca.host.call('terminal.sendText', { terminalId, text, enter: true })
        updated++
      } catch (error) {
        this.runtime.log('warn', `Could not update terminal ${terminalId}: ${String(error)}`)
      }
    }
    return {
      updated,
      message: updated
        ? `Updated ${updated} terminal${updated === 1 ? '' : 's'} with ${Object.keys(env).length} mise environment variable${Object.keys(env).length === 1 ? '' : 's'}`
        : 'No terminal could be updated',
    }
  }

  private async terminalIds(workspace: WorkspaceInfo): Promise<string[]> {
    try {
      if (this.runtime.orca.host.has('terminal.list')) {
        const { terminals } = await this.runtime.orca.host.call('terminal.list', { workspaceId: workspace.id })
        if (terminals.length) return terminals.map((terminal) => terminal.id)
      }
    } catch {
      // fall back to the focused context
    }
    const context = await this.runtime.workspaces.focusedContext()
    return context?.terminals.map((terminal) => terminal.id) ?? []
  }

  async openTerminalWithEnv(workspaceId?: string): Promise<TerminalHandle & { message: string }> {
    const { workspace } = await this.context(workspaceId)
    const binary = this.runtime.binaryInfo(workspace)
    if (!binary.found || !binary.path) throw new Error(binary.error ?? 'mise binary not found')
    const shell = interactiveShell()
    const args = ['exec', '--', shell]
    const command = formatCommand(binary.path, args)
    const handle = await openTerminal(this.runtime.orca, workspace, 'mise env', command)
    return { ...handle, message: `Opened a terminal with the mise environment (${command})` }
  }
}
