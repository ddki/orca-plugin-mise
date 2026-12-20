import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkspaceInfo } from './types'

type HostWorkspaceRow = {
  id: string
  kind: string
  name: string
  path: string
  branch: string | null
  hostId: string | null
}

export class WorkspaceNotLocalError extends Error {
  constructor(workspace: WorkspaceInfo) {
    super(`Workspace "${workspace.name}" is on ${workspace.hostId ?? 'another host'}; this plugin can only run mise on the local machine`)
    this.name = 'WorkspaceNotLocalError'
  }
}

export class WorkspaceService {
  private listCache?: { at: number; promise: Promise<WorkspaceInfo[]> }
  private contextCache?: {
    at: number
    promise: Promise<{ workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null>
  }

  constructor(
    private readonly orca: OrcaWorkerApi,
    private readonly log: (message: string) => void = () => {}
  ) {}

  invalidate(): void {
    this.listCache = undefined
    this.contextCache = undefined
  }

  private async fetchContext(): Promise<{ workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null> {
    try {
      if (!this.orca.host.has('workspace.readContext')) return null
      return await this.orca.host.call('workspace.readContext', {})
    } catch (error) {
      this.log(`workspace.readContext failed: ${String(error)}`)
      return null
    }
  }

  private readContext(): Promise<{ workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null> {
    if (!this.contextCache || Date.now() - this.contextCache.at > 500) {
      this.contextCache = { at: Date.now(), promise: this.fetchContext() }
    }
    return this.contextCache.promise
  }

  async list(): Promise<WorkspaceInfo[]> {
    if (!this.listCache || Date.now() - this.listCache.at > 500) {
      this.listCache = { at: Date.now(), promise: this.fetchList() }
    }
    return this.listCache.promise
  }

  private async fetchList(): Promise<WorkspaceInfo[]> {
    try {
      if (!this.orca.host.has('workspace.list')) return []
      const result = await this.orca.host.call('workspace.list', undefined)
      return (result.workspaces as HostWorkspaceRow[]).map((row) => toWorkspaceInfo(row))
    } catch (error) {
      this.log(`workspace.list failed: ${String(error)}`)
      return []
    }
  }

  /** The focused workspace, or the one named by id/storage, or the first local one. */
  async resolve(workspaceId?: string, selectedWorkspaceId?: string): Promise<WorkspaceInfo | null> {
    const workspaces = await this.list()
    const context = await this.readContext()
    const wanted = workspaceId ?? selectedWorkspaceId
    if (wanted) {
      const byId = workspaces.find((workspace) => workspace.id === wanted)
      if (byId) return byId
    }
    if (context?.workspaceId) {
      const focused = workspaces.find((workspace) => workspace.id === context.workspaceId)
      if (focused) return focused
    }
    const local = workspaces.find((workspace) => workspace.local)
    return local ?? workspaces[0] ?? null
  }

  async focusedContext(): Promise<{ workspaceId?: string; branch: string; displayName: string; terminals: { id: string; title?: string }[] } | null> {
    return this.readContext()
  }

  localPath(workspace: WorkspaceInfo | null): string {
    if (!workspace) throw new Error('No Orca workspace is focused. Open a workspace to use mise.')
    if (!workspace.local) throw new WorkspaceNotLocalError(workspace)
    return path.resolve(workspace.path)
  }
}

export function toWorkspaceInfo(row: HostWorkspaceRow): WorkspaceInfo {
  const lowered = row.path.toLowerCase()
  const wslPath = lowered.startsWith('\\\\wsl.localhost\\') || lowered.startsWith('\\\\wsl$\\') || lowered.startsWith('//wsl.localhost/')
  const local = (row.hostId === null || row.hostId === 'local') && !wslPath
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    branch: row.branch,
    kind: row.kind,
    hostId: row.hostId,
    local,
  }
}

export const MISE_CONFIG_NAME = /^\.?mise(\.[\w-]+)*\.toml$/
export const MISE_CONFIG_DIR_NAME = /^config(\.[\w-]+)*\.toml$/
export const MISE_LOCK_NAME = /^mise(\.[\w-]+)*\.lock$/
export const PITCHFORK_CONFIG_NAME = /^(pitchfork|pitchfork\.local)\.toml$/
export const IDIOMATIC_FILE_TO_TOOL: Record<string, string> = {
  '.crystal-version': 'crystal',
  '.exenv-version': 'elixir',
  '.go-version': 'go',
  'go.mod': 'go',
  '.java-version': 'java',
  '.sdkmanrc': 'java',
  '.nvmrc': 'node',
  '.node-version': 'node',
  '.python-version': 'python',
  '.python-versions': 'python',
  '.ruby-version': 'ruby',
  Gemfile: 'ruby',
  '.terraform-version': 'terraform',
  '.packer-version': 'packer',
  'main.tf': 'terraform',
  '.yarnrc': 'yarn',
}

export function isMiseNativeConfigPath(filePath: string): boolean {
  const base = path.basename(filePath)
  if (base === '.tool-versions') return true
  if (MISE_CONFIG_NAME.test(base)) return true
  if (MISE_CONFIG_DIR_NAME.test(base)) {
    const parent = path.basename(path.dirname(filePath))
    if (parent === 'mise' || parent === '.mise') return true
    if (parent === 'conf.d') {
      const grand = path.basename(path.dirname(path.dirname(filePath)))
      return grand === 'mise' || grand === '.mise'
    }
  }
  return false
}

export function isMiseConfigPath(filePath: string): boolean {
  const segments = filePath.split(/[\\/]/).filter(Boolean)
  const fileName = segments.at(-1) ?? ''
  const parent = segments.at(-2) ?? ''
  if (MISE_CONFIG_NAME.test(fileName)) return true
  if (parent === 'conf.d') {
    const grand = segments.at(-3) ?? ''
    return fileName.endsWith('.toml') && (grand === 'mise' || grand === '.mise')
  }
  return MISE_CONFIG_DIR_NAME.test(fileName) && (parent === 'mise' || parent === '.mise')
}

export function isToolVersionsFile(filePath: string): boolean {
  return path.basename(filePath) === '.tool-versions'
}

export function isPitchforkConfigPath(filePath: string): boolean {
  const base = path.basename(filePath)
  return base === 'pitchfork.toml' || base === 'pitchfork.local.toml' || (base === 'config.toml' && path.basename(path.dirname(filePath)) === 'pitchfork')
}

export function isMiseLockfilePath(filePath: string): boolean {
  return MISE_LOCK_NAME.test(path.basename(filePath))
}

export function getProjectRootFromConfigPath(filePath: string): string {
  let dir = path.dirname(filePath)
  const parent = path.basename(dir)
  if (parent === 'mise' || parent === '.mise') {
    dir = path.dirname(dir)
    if (path.basename(dir) === '.config') dir = path.dirname(dir)
  }
  return dir
}

export function configRootOfConfigPath(filePath: string): string {
  return path.dirname(filePath)
}

export function expandPath(filePath: string, cwd?: string): string {
  let value = filePath.trim()
  if (value === '~') value = os.homedir()
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(os.homedir(), value.slice(2))
  if (!path.isAbsolute(value) && cwd) value = path.resolve(cwd, value)
  return path.resolve(value)
}

export function displayPath(filePath: string, workspaceRoot?: string): string {
  if (!workspaceRoot) return filePath
  const relative = path.relative(workspaceRoot, filePath)
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : filePath
}

export function normalizeForComparison(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

export async function readText(filePath: string): Promise<string> {
  return readFile(filePath, 'utf8')
}

export async function writeText(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, content, 'utf8')
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

export async function readdirSafe(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

export function toWebUrl(website: string | undefined | null): string | undefined {
  if (!website) return undefined
  const candidate = website.replace(/^git\+/, '').replace(/^git:\/\//, '')
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate) ? candidate : `https://${candidate}`
  try {
    const url = new URL(withScheme)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

export function getWebsiteFromToolName(toolName: string, toolOptions?: Record<string, unknown>): string | undefined {
  if (!toolName) return undefined
  const [backendName, ...rest] = toolName.split(':')
  const repo = rest.join(':')
  if (!repo || !backendName) return undefined
  const provider = typeof toolOptions?.provider === 'string' ? toolOptions.provider : undefined
  const apiUrl = typeof toolOptions?.api_url === 'string' ? toolOptions.api_url : undefined
  const urlOption = typeof toolOptions?.url === 'string' ? toolOptions.url : undefined
  const channel = typeof toolOptions?.channel === 'string' ? toolOptions.channel : 'conda-forge'
  const fromApi = (fallbackHost: string): string => {
    if (apiUrl) {
      try {
        const url = new URL(apiUrl)
        return `${url.protocol}//${url.hostname}/${repo}`
      } catch {
        return `https://${fallbackHost}/${repo}`
      }
    }
    return `https://${fallbackHost}/${repo}`
  }
  switch (backendName) {
    case 'aqua':
      return toWebUrl(`https://github.com/${repo.split('/').slice(0, 2).join('/')}`)
    case 'ubi': {
      const name = repo.split('[')[0]?.split('/').slice(0, 2).join('/') || repo
      return toWebUrl(`https://${provider === 'gitlab' ? 'gitlab.com' : 'github.com'}/${name}`)
    }
    case 'spm':
      return toWebUrl(repo.startsWith('http') ? repo : `https://${provider === 'gitlab' ? 'gitlab.com' : 'github.com'}/${repo}`)
    case 'vfox':
    case 'github':
      return toWebUrl(fromApi('github.com'))
    case 'gitlab':
      return toWebUrl(fromApi('gitlab.com'))
    case 'http':
      return toWebUrl(urlOption ?? 'https://mise.jdx.dev/dev-tools/backends/http')
    case 'core':
      return toWebUrl(`https://mise.jdx.dev/lang/${repo}`)
    case 'npm':
      return toWebUrl(`https://www.npmjs.com/package/${repo}`)
    case 'cargo':
      return toWebUrl(`https://crates.io/crates/${repo}`)
    case 'gem':
      return toWebUrl(`https://rubygems.org/gems/${repo}`)
    case 'go':
      return toWebUrl(`https://pkg.go.dev/${repo}`)
    case 'pipx':
      if (repo.startsWith('git+')) return toWebUrl(repo.replace(/^git\+/, ''))
      if (repo.startsWith('https://')) return toWebUrl(repo)
      return toWebUrl(repo.includes('/') ? `https://github.com/${repo}` : `https://pypi.org/project/${repo}`)
    case 'dotnet':
      return toWebUrl(`https://www.nuget.org/packages/${repo}`)
    case 'conda':
      return toWebUrl(`https://anaconda.org/${channel}/${repo}`)
    case 'asdf':
      return toWebUrl(repo.startsWith('http') ? repo : `https://github.com/${repo}`)
    default:
      return undefined
  }
}
