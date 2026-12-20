import { lstat, readdir, readlink, realpath, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { parseToml, isTomlTable } from './toml'
import {
  RuntimeState,
  MIN_MISE_VERSION_FOR_LOCKFILE_LENSES,
  MIN_MISE_VERSION_FOR_PACKAGE_SEARCH,
  MIN_MISE_VERSION_FOR_REGISTRY_JSON,
} from './runtime'
import type {
  LockfileChange,
  LockfileReport,
  MiseTool,
  MiseToolInfo,
  MiseToolUpdate,
  RegistryEntry,
  ToolSearchResult,
  ToolView,
  WorkspaceInfo,
} from './types'
import { exists, getWebsiteFromToolName, isMiseNativeConfigPath, readText, toWebUrl } from './workspace'

const TOOL_ALIASES: Record<string, string> = { nodejs: 'node', golang: 'go' }

function normalizeToolKey(key: string): string {
  const name = key.replace(/\[.*\]$/, '').replace(/^core:/, '')
  return TOOL_ALIASES[name] ?? name
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestedVersionFromValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined
  if (isPlainObject(value)) return requestedVersionFromValue(value.version)
  return undefined
}

function isLazyToolDeclaration(declaration: unknown, requestedVersion: string): boolean {
  const isLazyTable = (value: unknown): boolean => isPlainObject(value) && value.lazy === true
  const entryVersion = (entry: unknown) => String(isPlainObject(entry) ? entry.version : entry)
  if (!Array.isArray(declaration)) return isLazyTable(declaration)
  const matching = declaration.filter((entry) => entryVersion(entry) === requestedVersion)
  if (matching.length) return matching.some(isLazyTable)
  return declaration.some((entry) => isLazyTable(entry) && entryVersion(entry).includes('{{'))
}

export function getMissingTools(tools: MiseTool[]): MiseTool[] {
  return tools.filter((tool) => !tool.installed && !tool.lazy)
}

function flattenTools(raw: Record<string, unknown>, extra: Partial<MiseTool> = {}): MiseTool[] {
  const tools: MiseTool[] = []
  for (const [toolName, entries] of Object.entries(raw ?? {})) {
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      if (!isPlainObject(entry)) continue
      tools.push({
        name: toolName,
        version: String(entry.version ?? ''),
        requested_version: String(entry.requested_version ?? entry.version ?? ''),
        installed: entry.installed === true,
        active: entry.active === true,
        install_path: String(entry.install_path ?? ''),
        source: isPlainObject(entry.source) && typeof entry.source.path === 'string'
          ? { type: String(entry.source.type ?? ''), path: entry.source.path }
          : undefined,
        lazy: entry.lazy === true ? true : undefined,
        scheduled_for_pruning: entry.scheduled_for_pruning === true ? true : undefined,
        ...extra,
      })
    }
  }
  return tools
}

export function parseToolSearchResults(stdout: string): ToolSearchResult[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', ...description] = line.split(/\s+/)
      return { name, description: description.join(' ') }
    })
}

export class ToolsService {
  constructor(
    private readonly runtime: RuntimeState,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: WorkspaceInfo | null; root: string }>
  ) {}

  private async context(workspaceId?: string) {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return { workspace, root }
  }

  async list(workspaceId?: string, options: { all?: boolean; includeMonorepo?: boolean } = {}): Promise<ToolView[]> {
    const { workspace, root } = await this.context(workspaceId)
    if (!this.runtime.binaryInfo(workspace).found) return []
    const args = options.all ? ['ls', '--offline', '--json'] : ['ls', '--current', '--offline', '--json']
    const includeMonorepo = options.includeMonorepo !== false && this.runtime.settings.boolean('resolveMonorepoProjectConfigs')
    const tasksPromise = includeMonorepo
      ? this.runtime
          .execMiseJson<Array<{ name?: string }>>(workspace, ['tasks', 'ls', '--json', '--all', '--hidden'])
          .catch(() => [] as Array<{ name?: string }>)
      : Promise.resolve([] as Array<{ name?: string }>)
    let tools: MiseTool[]
    try {
      const raw = await this.runtime.execMiseJson<Record<string, unknown>>(workspace, args)
      tools = flattenTools(raw)
    } catch (error) {
      this.runtime.log('warn', `tools list failed: ${String(error)}`)
      return []
    }
    const [lazyTools, extraTools] = await Promise.all([
      this.withLazyFlags(workspace, tools),
      includeMonorepo
        ? tasksPromise.then(async (tasks) => {
            try {
        const roots = new Set<string>()
        for (const task of tasks ?? []) {
          if (typeof task.name !== 'string' || !task.name.startsWith('//')) continue
          const colon = task.name.indexOf(':')
          const configRoot = task.name.slice(2, colon === -1 ? undefined : colon)
          if (configRoot) roots.add(path.join(root, configRoot))
        }
              return (
                await Promise.all(
          [...roots].slice(0, 20).map(async (projectRoot) => {
            try {
              const raw = await this.runtime.execMiseJson<Record<string, unknown>>(workspace, ['-C', projectRoot, 'ls', '--current', '--offline', '--json'])
              return flattenTools(raw, { projectRoot }).filter((tool) => tool.source?.path && path.resolve(tool.source.path).startsWith(path.resolve(projectRoot)))
            } catch {
              return []
            }
          })
                )
              ).flat()
            } catch {
              // monorepo project resolution is optional
              return [] as MiseTool[]
            }
          })
        : Promise.resolve([] as MiseTool[]),
    ])
    const result = [...lazyTools]
    const seen = new Set(result.map((tool) => `${tool.name}|${tool.requested_version}|${tool.source?.path ?? ''}`))
    for (const tool of extraTools) {
      const key = `${tool.name}|${tool.requested_version}|${tool.source?.path ?? ''}`
      if (!seen.has(key)) {
        seen.add(key)
        result.push(tool)
      }
    }
    return result.map((tool) => ({
      ...tool,
      projectLabel: tool.projectRoot ? path.relative(root, tool.projectRoot) || '.' : undefined,
    }))
  }

  async currentTools(workspaceId?: string): Promise<ToolView[]> {
    return this.list(workspaceId, { all: false, includeMonorepo: false })
  }

  private async withLazyFlags(workspace: WorkspaceInfo, tools: MiseTool[]): Promise<MiseTool[]> {
    const cache = new Map<string, Promise<Record<string, unknown> | null>>()
    const readTools = (file: string) => {
      let promise = cache.get(file)
      if (!promise) {
        promise = readText(file)
          .then((text) => {
            const parsed = parseToml(text)
            return isTomlTable(parsed.tools) ? (parsed.tools as Record<string, unknown>) : {}
          })
          .catch(() => null)
        cache.set(file, promise)
      }
      return promise
    }
    return Promise.all(
      tools.map(async (tool) => {
        if (tool.installed) return tool
        const source = tool.source?.path
        if (source && /\.toml$/i.test(source) && isMiseNativeConfigPath(source)) {
          const configTools = await readTools(source)
          if (configTools) {
            const declaration = Object.prototype.hasOwnProperty.call(configTools, tool.name)
              ? configTools[tool.name]
              : configTools[Object.keys(configTools).find((key) => normalizeToolKey(key) === tool.name) ?? '']
            if (isLazyToolDeclaration(declaration, tool.requested_version)) return { ...tool, lazy: true }
          }
        }
        try {
          const info = await this.toolInfo(workspace, tool.name)
          if (info?.tool_options?.lazy === true) return { ...tool, lazy: true }
        } catch {
          // not lazy
        }
        return tool
      })
    )
  }

  async toolInfo(workspace: WorkspaceInfo, name: string): Promise<MiseToolInfo> {
    return this.runtime.execMiseJson<MiseToolInfo>(workspace, ['tool', name, '--json'], { ttlSeconds: 60 })
  }

  async info(workspaceId: string | undefined, name: string): Promise<{
    info: MiseToolInfo | null
    website?: string
    bins?: string[]
    binPaths?: string[]
    error?: string
  }> {
    const { workspace } = await this.context(workspaceId)
    try {
      const info = await this.toolInfo(workspace, name)
      const website = info.url ? toWebUrl(info.url) : getWebsiteFromToolName(info.backend, info.tool_options as Record<string, unknown>)
      let bins: string[] = []
      let binPaths: string[] = []
      try {
        binPaths = await this.binPaths(workspaceId, name)
      } catch {
        binPaths = []
      }
      try {
        bins = await this.allBins(workspaceId, name)
      } catch {
        bins = []
      }
      return { info, website, bins, binPaths }
    } catch (error) {
      return { info: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async binPaths(workspaceId: string | undefined, name: string): Promise<string[]> {
    const { workspace } = await this.context(workspaceId)
    const stdout = await this.runtime.execMiseText(workspace, ['bin-paths', name])
    return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  }

  async which(workspaceId: string | undefined, name: string): Promise<string | undefined> {
    const { workspace } = await this.context(workspaceId)
    try {
      const stdout = await this.runtime.execMiseText(workspace, ['which', name])
      const value = stdout.trim()
      return value || undefined
    } catch {
      return undefined
    }
  }

  async allBins(workspaceId: string | undefined, name: string): Promise<string[]> {
    const binDirs = await this.binPaths(workspaceId, name)
    const files: string[] = []
    for (const dir of binDirs) {
      try {
        for (const entry of await readdir(dir)) files.push(path.join(dir, entry))
      } catch {
        // missing directory
      }
    }
    return files
  }

  async registry(workspaceId: string | undefined, query?: string, limit = 200): Promise<{ entries: RegistryEntry[]; total: number }> {
    const { workspace } = await this.context(workspaceId)
    const canJson = await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_REGISTRY_JSON)
    let entries: RegistryEntry[] = []
    if (canJson) {
      try {
        entries = await this.runtime.execMiseJson<RegistryEntry[]>(workspace, ['registry', '--json'], { setMiseEnv: false, ttlSeconds: 600 })
      } catch {
        entries = []
      }
    }
    if (!entries.length) {
      const text = await this.runtime.execMiseText(workspace, ['registry'], { setMiseEnv: false, ttlSeconds: 600 }).catch(() => '')
      entries = text
        .trim()
        .split(/\r?\n/)
        .map((line) => {
          const [short = '', ...backends] = line.trim().split(/\s+/)
          return { short, backends, description: undefined }
        })
        .filter((entry) => entry.short && entry.backends?.[0]?.includes(':'))
    }
    const deduped = new Map<string, RegistryEntry>()
    for (const entry of entries) {
      if (!entry?.short || deduped.has(entry.short)) continue
      deduped.set(entry.short, entry)
    }
    let all = [...deduped.values()].sort((a, b) => a.short.localeCompare(b.short))
    const total = all.length
    const needle = query?.trim().toLowerCase()
    if (needle) {
      all = all.filter((entry) =>
        entry.short.toLowerCase().includes(needle) ||
        entry.description?.toLowerCase().includes(needle) ||
        entry.aliases?.some((alias) => alias.toLowerCase().includes(needle)) ||
        entry.backends?.some((backend) => backend.toLowerCase().includes(needle))
      )
    }
    return { entries: all.slice(0, Math.max(1, Math.min(limit, 1000))), total }
  }

  async search(workspaceId: string | undefined, query: string): Promise<ToolSearchResult[]> {
    const { workspace } = await this.context(workspaceId)
    const trimmed = query.trim()
    if (!trimmed) return []
    if (await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_PACKAGE_SEARCH)) {
      try {
        const stdout = await this.runtime.execMiseText(workspace, ['search', trimmed, '--no-header'], { setMiseEnv: false, ttlSeconds: 300 })
        const parsed = parseToolSearchResults(stdout)
        if (parsed.length) return parsed.slice(0, 100)
      } catch {
        // fall back to the registry below
      }
    }
    const registry = await this.registry(workspaceId, trimmed, 100)
    return registry.entries.map((entry) => ({ name: entry.short, description: entry.description ?? '' }))
  }

  async remoteVersions(workspaceId: string | undefined, tool: string, yes = false): Promise<{ versions: string[]; needsTrust?: boolean; error?: string }> {
    const { workspace } = await this.context(workspaceId)
    try {
      const stdout = await this.runtime.execMiseText(workspace, ['ls-remote', tool, ...(yes ? ['--yes'] : [])], { setMiseEnv: false, ttlSeconds: 120 })
      if (yes) return this.remoteVersions(workspaceId, tool, false)
      return { versions: stdout.trim().split(/\r?\n/).filter(Boolean).reverse() }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('community-developed plugin')) {
        return { versions: [], needsTrust: true }
      }
      return { versions: [], error: message }
    }
  }

  async outdated(workspaceId: string | undefined, bump = false): Promise<MiseToolUpdate[]> {
    const { workspace } = await this.context(workspaceId)
    try {
      const raw = await this.runtime.execMiseJson<Record<string, {
        name?: string
        requested?: string
        current?: string
        latest?: string | null
        bump?: string | null
        release_url?: string
        source?: { type: string; path: string }
      }>>(workspace, ['outdated', ...(bump ? ['--bump'] : []), '--json'], { cache: !bump, ttlSeconds: 60 })
      return Object.entries(raw ?? {}).map(([name, entry]) => ({
        name,
        version: String(entry.current ?? ''),
        requested_version: String(entry.requested ?? ''),
        latest: entry.latest ?? null,
        bump: entry.bump ?? null,
        release_url: toWebUrl(entry.release_url),
        source: entry.source,
      }))
    } catch (error) {
      this.runtime.log('warn', `outdated failed: ${String(error)}`)
      return []
    }
  }

  buildActionArgs(action: string, input: {
    tool?: string
    version?: string
    file?: string
    global?: boolean
    dryRun?: boolean
    bump?: boolean
    args?: string[]
  }, workspaceRoot: string, keepReplaced: boolean, supportsNoPrune: boolean): string[] {
    if (input.args?.length) return input.args
    const { tool, version, file, global, dryRun } = input
    switch (action) {
      case 'install':
        if (!tool) throw new Error('A tool is required to install')
        return ['install', version ? `${tool}@${version}` : tool]
      case 'installAll':
        return ['install']
      case 'uninstall':
        if (!tool) throw new Error('A tool is required to uninstall')
        return version ? ['uninstall', `${tool}@${version}`] : ['uninstall', tool]
      case 'use':
        if (!tool) throw new Error('A tool is required to use')
        return [
          'use',
          ...(global ? ['-g'] : []),
          ...(file ? ['--path', normalizeUsePath(file, workspaceRoot)] : []),
          version ? `${tool}@${version}` : tool,
        ]
      case 'upgrade':
        if (!tool) throw new Error('A tool is required to upgrade')
        return [
          'up',
          ...(input.bump ? ['--bump'] : []),
          ...(keepReplaced && supportsNoPrune ? ['--no-prune'] : []),
          tool,
        ]
      case 'upgradeAll':
        return ['up', ...(input.bump ? ['--bump'] : []), ...(dryRun ? ['--dry-run'] : [])]
      case 'prune':
        return ['prune', ...(dryRun ? ['--dry-run'] : [])]
      case 'reshim':
        return ['reshim']
      case 'lock':
        return ['lock']
      case 'lockBump':
        return ['lock', '--bump']
      case 'lockUpgrade':
        return ['lock', '--upgrade']
      case 'selfUpdate':
        return ['self-update', '-y']
      case 'removeFromConfig':
        if (!tool) throw new Error('A tool is required')
        return ['use', ...(file ? ['--path', normalizeUsePath(file, workspaceRoot)] : []), '--rm', tool]
      case 'fmt':
        return ['fmt']
      case 'doctor':
        return ['doctor']
      default:
        throw new Error(`Unknown tool action: ${action}`)
    }
  }

  async lockfileReport(workspaceId: string | undefined, bump = false): Promise<LockfileReport> {
    const { workspace, root } = await this.context(workspaceId)
    const supported = await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_LOCKFILE_LENSES)
    if (!supported) {
      return { root, supported: false, hasLockfile: false, changes: [], bumpChanges: [] }
    }
    const lockfilePath = path.join(root, 'mise.lock')
    const localLockfilePath = path.join(root, 'mise.local.lock')
    const hasLockfile = (await exists(lockfilePath)) || (await exists(localLockfilePath))
    let lockfileEnabled: boolean | undefined
    try {
      const value = await this.runtime.miseSetting(workspace, 'lockfile')
      if (value !== undefined) lockfileEnabled = value.trim() === 'true'
    } catch {
      lockfileEnabled = undefined
    }
    const run = async (extra: string[]): Promise<LockfileChange[]> => {
      try {
        const raw = await this.runtime.execMiseJson<LockfileChange[]>(workspace, ['-C', root, 'lock', '--dry-run', '--json', ...extra], { cache: !extra.length, ttlSeconds: 60 })
        return Array.isArray(raw) ? raw : []
      } catch (error) {
        throw error
      }
    }
    let changes: LockfileChange[] = []
    let bumpChanges: LockfileChange[] = []
    let error: string | undefined
    try {
      changes = await run([])
      if (bump) bumpChanges = await run(['--bump'])
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
    return {
      root,
      supported: true,
      lockfileEnabled,
      hasLockfile,
      lockfilePath: hasLockfile ? ((await exists(lockfilePath)) ? lockfilePath : localLockfilePath) : undefined,
      changes,
      bumpChanges,
      error,
    }
  }

  async stableInstallPath(workspace: WorkspaceInfo, workspaceId: string | undefined, tool: MiseTool): Promise<string> {
    if (!tool.install_path) return tool.install_path
    try {
      const dirs = await this.runtime.miseDirs(workspace)
      const installsDir = process.env.MISE_INSTALLS_DIR || (dirs.data ? path.join(dirs.data, 'installs') : undefined)
      if (!installsDir) return tool.install_path
      const globalTools = await this.runtime.execMiseJson<Record<string, Array<{ install_path: string }>>>(workspace, ['ls', '--global', '--offline', '--json'])
      if (!globalTools?.[tool.name]?.some((entry) => entry.install_path === tool.install_path)) return tool.install_path
      const toolDir = path.dirname(tool.install_path)
      if (path.relative(installsDir, toolDir) !== path.basename(toolDir)) return tool.install_path
      const globalLink = path.join(toolDir, 'global')
      const [linkTarget, installPath] = await Promise.all([realpath(globalLink), realpath(tool.install_path)])
      return linkTarget === installPath ? globalLink : tool.install_path
    } catch {
      return tool.install_path
    }
  }

  async createSymlink(
    workspace: WorkspaceInfo,
    workspaceId: string | undefined,
    binName: string,
    targetPath: string,
    targetType: 'file' | 'dir' = 'file'
  ): Promise<string> {
    const symLinksFolder = this.runtime.settings.string('configureExtensionsSymLinksFolder').trim() || '.vscode/mise-tools'
    const root = this.runtime.workspaces.localPath(workspace)
    const toolsPath = path.isAbsolute(symLinksFolder) ? symLinksFolder : path.join(root, symLinksFolder)
    const sanitized = binName.replace(/[^a-zA-Z0-9.-]/g, '_')
    const linkPath = path.join(toolsPath, sanitized)
    const configuredPath = path.isAbsolute(symLinksFolder)
      ? linkPath
      : path.join('${workspaceFolder}', symLinksFolder, sanitized)
    await import('node:fs/promises').then((fs) => fs.mkdir(toolsPath, { recursive: true }))
    try {
      const stats = await lstat(linkPath)
      if (stats.isSymbolicLink()) {
        const current = await readlink(linkPath)
        if (current === targetPath) return configuredPath
        await rm(linkPath, { force: true })
      } else {
        return configuredPath
      }
    } catch {
      // no link yet
    }
    try {
      await symlink(targetPath, linkPath, targetType)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error
    }
    return configuredPath
  }
}

function normalizeUsePath(filePath: string, workspaceRoot: string): string {
  const absolute = path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath)
  if (process.platform === 'win32') return absolute.replace(/\\/g, '/').replace(/^\//, '')
  return absolute
}
