import { readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseToml, isTomlTable } from './toml'
import { RuntimeState, STORAGE_KEYS } from './runtime'
import type {
  MiseProjectsData,
  ProjectConfigFileView,
  ProjectEntryView,
  ProjectToolView,
  WorkspaceInfo,
} from './types'
import {
  IDIOMATIC_FILE_TO_TOOL,
  configRootOfConfigPath,
  exists,
  getProjectRootFromConfigPath,
  isMiseConfigPath,
  isMiseNativeConfigPath,
  isToolVersionsFile,
  readText,
  toWorkspaceInfo,
} from './workspace'

export type ConfigWithTools = { path: string; tools: Record<string, unknown> }
type LsAllSourcesOutput = Record<string, Array<{ version: string; installed?: boolean; sources?: Array<{ type: string; path: string; requested_version: string }> }>>

export function formatToolVersion(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((entry) => formatToolVersion(entry)).join(', ')
  if (value && typeof value === 'object' && 'version' in value) return formatToolVersion((value as { version: unknown }).version)
  return value === undefined ? '' : JSON.stringify(value)
}

export function parseToolVersionsContent(content: string): Record<string, string> {
  const tools: Record<string, string> = {}
  for (const line of content.split(/\r?\n/)) {
    const withoutComment = line.split('#')[0]?.trim()
    if (!withoutComment) continue
    const [name, ...versions] = withoutComment.split(/\s+/)
    if (name && versions.length) tools[name] = versions.join(' ')
  }
  return tools
}

export function configsFromLsAllSources(output: LsAllSourcesOutput): ConfigWithTools[] {
  const toolsByPath = new Map<string, Record<string, unknown>>()
  for (const [toolName, versions] of Object.entries(output ?? {})) {
    for (const version of versions ?? []) {
      for (const source of version.sources ?? []) {
        const tools = toolsByPath.get(source.path) ?? {}
        const existing = tools[toolName] as { version?: string } | undefined
        tools[toolName] = {
          version: existing?.version ? `${existing.version}, ${source.requested_version}` : source.requested_version,
          resolvedVersion: version.version,
          installed: version.installed,
        }
        toolsByPath.set(source.path, tools)
      }
    }
  }
  return [...toolsByPath.entries()].map(([filePath, tools]) => ({ path: filePath, tools }))
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'target', 'vendor'])

export async function findMiseConfigsInDir(dir: string, options: { maxDepth?: number; includeIdiomatic?: boolean } = {}): Promise<string[]> {
  const maxDepth = options.maxDepth ?? 5
  const includeIdiomatic = options.includeIdiomatic ?? true
  const found: string[] = []
  const walk = async (currentDir: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    const subDirs: string[] = []
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isFile()) {
        if (isMiseNativeConfigPath(fullPath) || (includeIdiomatic && Object.prototype.hasOwnProperty.call(IDIOMATIC_FILE_TO_TOOL, entry.name))) {
          found.push(fullPath)
        }
      } else if (entry.isDirectory() && depth < maxDepth) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue
        if (entry.name.startsWith('.') && entry.name !== '.mise' && entry.name !== '.config') continue
        subDirs.push(fullPath)
      }
    }
    await Promise.all(subDirs.map((subDir) => walk(subDir, depth + 1)))
  }
  await walk(path.resolve(dir), 0)
  return found.sort()
}

function configPrecedence(filePath: string): number {
  const base = path.basename(filePath)
  if (!isMiseNativeConfigPath(filePath)) return 0
  if (base.includes('.local.')) return 3
  if (base.replace(/^\./, '').split('.').length > 2) return 2
  return 1
}

export function buildProjectsData(
  configs: ConfigWithTools[],
  options: { globalConfigPaths?: string[]; homeDir?: string } = {}
): Omit<MiseProjectsData, 'scanDirectories'> {
  const homeDir = options.homeDir ?? os.homedir()
  const globalPrefixes = [path.join(homeDir, '.config', 'mise') + path.sep, path.join(homeDir, '.mise') + path.sep]
  const explicitGlobal = new Set((options.globalConfigPaths ?? []).map((entry) => path.normalize(entry)))
  const isGlobal = (configPath: string) => {
    const normalized = path.normalize(configPath)
    return explicitGlobal.has(normalized) || globalPrefixes.some((prefix) => normalized.startsWith(prefix))
  }
  const globalTools: Record<string, string> = {}
  const projectConfigs: ConfigWithTools[] = []
  for (const config of configs) {
    if (isGlobal(config.path)) {
      for (const [name, version] of Object.entries(config.tools ?? {})) globalTools[name] = formatToolVersion(version)
    } else {
      projectConfigs.push(config)
    }
  }
  const configsByRoot = new Map<string, ConfigWithTools[]>()
  for (const config of projectConfigs) {
    const rootDir = getProjectRootFromConfigPath(config.path)
    const list = configsByRoot.get(rootDir) ?? []
    list.push(config)
    configsByRoot.set(rootDir, list)
  }
  const projects: ProjectEntryView[] = []
  for (const [rootDir, rootConfigs] of configsByRoot) {
    const sortedConfigs = [...rootConfigs].sort(
      (a, b) => configPrecedence(a.path) - configPrecedence(b.path) || a.path.localeCompare(b.path)
    )
    const toolsByName = new Map<string, ProjectToolView>()
    for (const config of sortedConfigs) {
      const idiomatic = !isMiseNativeConfigPath(config.path)
      for (const [name, version] of Object.entries(config.tools ?? {})) {
        const formatted = formatToolVersion(version)
        const detail = version && typeof version === 'object' && !Array.isArray(version)
          ? (version as { resolvedVersion?: string; installed?: boolean })
          : undefined
        toolsByName.set(name, {
          name,
          version: formatted,
          source: config.path,
          idiomatic,
          globalVersion: globalTools[name],
          overridesGlobal: globalTools[name] !== undefined && globalTools[name] !== formatted,
          resolvedVersion: detail?.resolvedVersion,
          installed: detail?.installed,
        })
      }
    }
    projects.push({
      rootDir,
      configs: sortedConfigs.map((config) => ({ path: config.path, idiomatic: !isMiseNativeConfigPath(config.path) })),
      tools: [...toolsByName.values()].sort((a, b) => a.name.localeCompare(b.name)),
      hasMiseConfig: sortedConfigs.some((config) => isMiseNativeConfigPath(config.path)),
    })
  }
  const configFiles: ProjectConfigFileView[] = configs
    .map((config) => ({
      path: config.path,
      idiomatic: !isMiseNativeConfigPath(config.path),
      global: isGlobal(config.path),
      tools: Object.fromEntries(Object.entries(config.tools ?? {}).map(([name, version]) => [name, formatToolVersion(version)])),
    }))
    .sort((a, b) => a.path.localeCompare(b.path))
  return { projects: projects.sort((a, b) => a.rootDir.localeCompare(b.rootDir)), configFiles }
}

async function parseConfigTools(filePath: string): Promise<ConfigWithTools | undefined> {
  try {
    if (!(await exists(filePath))) return undefined
    if (filePath.endsWith('.toml')) {
      const parsed = parseToml(await readText(filePath))
      return { path: filePath, tools: isTomlTable(parsed.tools) ? (parsed.tools as Record<string, unknown>) : {} }
    }
    if (isToolVersionsFile(filePath)) {
      return { path: filePath, tools: parseToolVersionsContent(await readText(filePath)) }
    }
    const base = path.basename(filePath)
    if (Object.prototype.hasOwnProperty.call(IDIOMATIC_FILE_TO_TOOL, base)) {
      return { path: filePath, tools: { [IDIOMATIC_FILE_TO_TOOL[base] as string]: (await readText(filePath)).trim() } }
    }
    return { path: filePath, tools: {} }
  } catch {
    return undefined
  }
}

export class ProjectsService {
  constructor(
    private readonly runtime: RuntimeState,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: WorkspaceInfo | null; root: string }>
  ) {}

  async getScanDirectories(): Promise<string[]> {
    const dirs = await this.runtime.storageGet<string[]>(STORAGE_KEYS.scanDirectories, [])
    return Array.isArray(dirs) ? dirs.filter((entry): entry is string => typeof entry === 'string') : []
  }

  async addScanDirectory(dir: string): Promise<string[]> {
    const trimmed = dir.trim()
    if (!trimmed) throw new Error('A directory path is required')
    const dirs = await this.getScanDirectories()
    if (!dirs.includes(trimmed)) {
      dirs.push(trimmed)
      await this.runtime.storageSet(STORAGE_KEYS.scanDirectories, dirs)
    }
    return dirs
  }

  async removeScanDirectory(dir: string): Promise<string[]> {
    const dirs = (await this.getScanDirectories()).filter((entry) => entry !== dir)
    await this.runtime.storageSet(STORAGE_KEYS.scanDirectories, dirs)
    return dirs
  }

  async list(workspaceId?: string): Promise<MiseProjectsData & { error?: string }> {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const configsByPath = new Map<string, ConfigWithTools>()
    const addConfig = (config: ConfigWithTools | undefined) => {
      if (!config) return
      const normalized = path.resolve(config.path)
      if (isMiseConfigPath(normalized) || !configsByPath.has(normalized)) configsByPath.set(normalized, { ...config, path: normalized })
    }
    // Start the independent scans together instead of serialising workspaces,
    // all-sources tools, idiomatic files and scan directories.
    const scanDirectoriesPromise = this.getScanDirectories()
    const lsAllPromise = this.runtime
      .execMiseJson<LsAllSourcesOutput>(workspace, ['ls', '--all-sources', '--json'], { setMiseEnv: false, ttlSeconds: 60 })
      .catch(() => undefined)
    // Config files loaded in this workspace and in the other local workspaces.
    const workspaces = await this.runtime.workspaces.list()
    const localWorkspaces = [workspace, ...workspaces.filter((entry) => entry.local && entry.id !== workspace.id)].slice(0, 16)
    await Promise.all(
      localWorkspaces.map(async (entry, index) => {
        try {
          const listed = index === 0
            ? await this.runtime.configFiles(workspace)
            : await this.runtime.execMiseJson<Array<{ path: string }>>(workspace, ['-C', entry.path, 'config', 'ls', '--json'], { timeoutMs: 10_000, ttlSeconds: 30 })
          await Promise.all((listed ?? []).map(async (config) => {
            const parsed = await parseConfigTools(config.path)
            if (parsed) addConfig(parsed)
          }))
        } catch {
          // a workspace without mise config is fine
        }
      })
    )
    // Idiomatic version files in the workspace root.
    await Promise.all(
      Object.entries(IDIOMATIC_FILE_TO_TOOL).map(async ([name, tool]) => {
        const filePath = path.join(root, name)
        if (!(await exists(filePath))) return
        if (isMiseConfigPath(filePath)) return
        addConfig({ path: filePath, tools: { [tool]: (await readText(filePath)).trim() } })
      })
    )
    const scanDirectories = await scanDirectoriesPromise
    const scanned = (
      await Promise.all(scanDirectories.map((dir) => findMiseConfigsInDir(dir).catch(() => [] as string[])))
    ).flat()
    await Promise.all(
      scanned.map(async (filePath) => {
        if (configsByPath.has(path.resolve(filePath))) return
        addConfig(await parseConfigTools(filePath))
      })
    )
    // Tools from every config file mise knows, when this mise supports it.
    const raw = await lsAllPromise
    if (raw) {
      for (const config of configsFromLsAllSources(raw)) {
        const existing = configsByPath.get(path.resolve(config.path))
        configsByPath.set(path.resolve(config.path), {
          path: path.resolve(config.path),
          tools: { ...(existing?.tools ?? {}), ...config.tools },
        })
      }
    }
    const data = buildProjectsData([...configsByPath.values()], {
      globalConfigPaths: process.env.MISE_GLOBAL_CONFIG_FILE ? [process.env.MISE_GLOBAL_CONFIG_FILE] : [],
    })
    return { ...data, scanDirectories }
  }
}
