import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { MiseBinaryInfo } from './types'

export type ExecOptions = {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  maxBuffer?: number
  allowFailure?: boolean
  input?: string
}

export type ExecResult = {
  stdout: string
  stderr: string
  code: number
}

export class ExecError extends Error {
  readonly command: string
  readonly args: string[]
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string

  constructor(command: string, args: string[], code: number | null, stdout: string, stderr: string, message?: string) {
    const detail = (stderr || stdout || message || '').trim()
    super(`${command} ${args.join(' ')} failed${code === null ? '' : ` (exit ${code})`}${detail ? `: ${detail}` : ''}`)
    this.name = 'ExecError'
    this.command = command
    this.args = args
    this.code = code
    this.stdout = stdout
    this.stderr = stderr
  }
}

/** Runs a program without a shell and collects UTF-8 output. */
export function runProcess(command: string, args: string[], options: ExecOptions = {}): Promise<ExecResult> {
  const { cwd, env = process.env, timeoutMs = 30_000, maxBuffer = 16 * 1024 * 1024, allowFailure = false, input } = options
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, {
        cwd,
        env,
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new ExecError(command, args, null, '', '', error instanceof Error ? error.message : String(error)))
      return
    }
    const out: Buffer[] = []
    const err: Buffer[] = []
    let outSize = 0
    let errSize = 0
    let settled = false
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          if (settled) return
          settled = true
          try {
            child.kill()
          } catch {
            // already gone
          }
          const stdout = Buffer.concat(out).toString('utf8')
          const stderr = Buffer.concat(err).toString('utf8')
          reject(new ExecError(command, args, null, stdout, stderr, `timed out after ${timeoutMs}ms`))
        }, timeoutMs)
      : undefined

    child.stdout?.on('data', (chunk: Buffer) => {
      if (outSize < maxBuffer) {
        out.push(chunk)
        outSize += chunk.length
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (errSize < maxBuffer) {
        err.push(chunk)
        errSize += chunk.length
      }
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      reject(new ExecError(command, args, null, Buffer.concat(out).toString('utf8'), Buffer.concat(err).toString('utf8'), error.message))
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const stdout = Buffer.concat(out).toString('utf8')
      const stderr = Buffer.concat(err).toString('utf8')
      if (code !== 0 && !allowFailure) {
        reject(new ExecError(command, args, code, stdout, stderr))
        return
      }
      resolve({ stdout, stderr, code: code ?? 0 })
    })
    if (input !== undefined) {
      child.stdin?.end(input)
    } else {
      child.stdin?.end()
    }
  })
}

export function mergeEnv(base: NodeJS.ProcessEnv = process.env, extra?: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, GIT_TERMINAL_PROMPT: '0' }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined) delete env[key]
      else env[key] = value
    }
  }
  return env
}

export function expandHome(filePath: string): string {
  if (filePath === '~') return os.homedir()
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) return path.join(os.homedir(), filePath.slice(2))
  return filePath
}

export function resolveConfiguredPath(configured: string, workspaceRoot?: string): string {
  let value = expandHome(configured.trim())
  if (workspaceRoot) {
    value = value
      .replaceAll('${workspaceFolder}', workspaceRoot)
      .replaceAll('${workspaceRoot}', workspaceRoot)
  }
  const looksLikePath = value.includes('/') || value.includes('\\') || value.startsWith('.') || path.isAbsolute(value)
  if (looksLikePath && !path.isAbsolute(value) && workspaceRoot) {
    return path.resolve(workspaceRoot, value)
  }
  return value
}

export function isWindows(): boolean {
  return process.platform === 'win32'
}

export function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => {
    const resolved = path.resolve(value)
    return isWindows() ? resolved.toLowerCase() : resolved
  }
  return normalize(a) === normalize(b)
}

export function isPathInside(parent: string, child: string): boolean {
  const relative = path.relative(
    isWindows() ? path.resolve(parent).toLowerCase() : path.resolve(parent),
    isWindows() ? path.resolve(child).toLowerCase() : path.resolve(child)
  )
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile()) return false
    if (isWindows()) return true
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Find an executable on PATH (or an explicit path). */
export function locateCommand(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!name) return undefined
  const hasSeparator = name.includes('/') || name.includes('\\')
  if (hasSeparator || path.isAbsolute(name)) {
    return isExecutableFile(name) ? name : undefined
  }
  const pathVar = env.PATH ?? env.Path ?? ''
  const dirs = pathVar.split(path.delimiter).filter(Boolean)
  const extensions = isWindows()
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const dir of dirs) {
    const base = path.join(dir, name)
    if (isWindows() && path.extname(name)) {
      if (isExecutableFile(base)) return base
    }
    for (const ext of extensions) {
      const candidate = isWindows() && !base.toLowerCase().endsWith(ext.toLowerCase()) ? `${base}${ext}` : base
      if (isExecutableFile(candidate)) return candidate
    }
  }
  return undefined
}

function commonMiseLocations(): string[] {
  const home = os.homedir()
  const localAppData = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')
  const locations = [
    path.join(home, '.local', 'bin', 'mise'),
    path.join(home, '.local', 'share', 'mise', 'bin', 'mise'),
    path.join(home, '.cargo', 'bin', 'mise'),
    path.join(home, 'bin', 'mise'),
    path.join(home, '.local', 'bin', 'mise.exe'),
    path.join(home, '.local', 'share', 'mise', 'bin', 'mise.exe'),
    path.join(home, '.cargo', 'bin', 'mise.exe'),
    path.join(home, 'bin', 'mise.exe'),
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'mise.exe'),
    path.join(localAppData, 'Programs', 'mise', 'bin', 'mise.exe'),
    path.join(home, 'scoop', 'shims', 'mise.exe'),
    '/opt/homebrew/bin/mise',
    '/usr/local/bin/mise',
    '/usr/bin/mise',
    '/home/linuxbrew/.linuxbrew/bin/mise',
  ]
  // Newer WinGet installs can point PATH directly at the package directory
  // instead of a Links shim; find that binary even when the Orca process has a
  // stale PATH from before the update.
  try {
    const packages = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages')
    for (const entry of readdirSync(packages)) {
      if (entry.toLowerCase().startsWith('jdx.mise_')) {
        locations.unshift(path.join(packages, entry, 'mise', 'bin', 'mise.exe'))
      }
    }
  } catch {
    // no WinGet packages directory
  }
  return locations
}

/**
 * `mise mcp` servers keep mise.exe open on Windows, which makes package
 * manager updates fail with "Access is denied". Stop only those MCP processes
 * before updating; mise commands and daemons are left alone.
 */
export async function stopMiseMcpServers(): Promise<number> {
  try {
    if (!isWindows()) return 0
    const script = [
      "$ids = @()",
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'mise.exe' -and $_.CommandLine -match '\\bmcp\\b' } | ForEach-Object { $ids += $_.ProcessId; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
      "$ids -join ','",
    ].join('; ')
    const { stdout } = await runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeoutMs: 8000,
      allowFailure: true,
    })
    return stdout.split(/[,\s]+/).filter((entry) => /^\d+$/.test(entry)).length
  } catch {
    return 0
  }
}

export function findMiseBinary(
  configuredValue: string,
  workspaceRoot: string | undefined,
  options: { autoDetect?: boolean; skipWorkspaceApproval?: boolean; approvedBinaries?: Record<string, string> } = {}
): MiseBinaryInfo {
  const configured = configuredValue.trim() || 'mise'
  const resolved = resolveConfiguredPath(configured, workspaceRoot)
  const isExplicit = configured !== 'mise'
  const workspaceBinaryCandidate = workspaceRoot && isPathInside(workspaceRoot, resolved) ? resolved : undefined

  let foundPath: string | undefined
  let source: MiseBinaryInfo['source'] = 'missing'
  if (isExplicit) {
    if (isExecutableFile(resolved)) {
      foundPath = path.resolve(resolved)
      source = 'configured'
    }
  } else {
    foundPath = locateCommand('mise')
    if (foundPath) source = 'path'
    if (!foundPath && options.autoDetect !== false) {
      for (const candidate of commonMiseLocations()) {
        if (isExecutableFile(candidate)) {
          foundPath = candidate
          source = 'detected'
          break
        }
      }
    }
  }

  if (!foundPath) {
    return {
      found: false,
      configured,
      source: 'missing',
      workspaceBinary: false,
      approved: false,
      needsApproval: false,
      error: isExplicit
        ? `mise binary not found at ${resolved}`
        : 'mise binary not found on PATH or in common install locations',
    }
  }

  const absolute = path.resolve(foundPath)
  const workspaceBinary = Boolean(workspaceRoot && isPathInside(workspaceRoot, absolute))
  let approvalKey: string | undefined
  if (workspaceBinary) {
    source = 'workspace'
    try {
      const digest = createHash('sha256').update(readFileSync(absolute)).digest('hex')
      approvalKey = `${absolute}:${digest}`
    } catch {
      approvalKey = absolute
    }
  }
  const approved = workspaceBinary
    ? Boolean(options.skipWorkspaceApproval || (approvalKey && options.approvedBinaries?.[approvalKey]))
    : true
  const needsApproval = workspaceBinary && !approved
  return {
    found: true,
    path: absolute,
    configured,
    source,
    workspaceBinary,
    approved,
    needsApproval: Boolean(needsApproval),
    ...(needsApproval ? { error: 'The mise binary is inside this workspace and has not been approved yet' } : {}),
  }
}

export function approvalKeyFor(filePath: string): string {
  try {
    const absolute = path.resolve(filePath)
    const digest = createHash('sha256').update(readFileSync(absolute)).digest('hex')
    return `${absolute}:${digest}`
  } catch {
    return path.resolve(filePath)
  }
}

/** Quote one argument for a POSIX shell or PowerShell command line. */
export function quoteArg(arg: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    if (arg === '') return "''"
    if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(arg)) return arg
    return `'${arg.replaceAll("'", "''")}'`
  }
  if (arg === '') return "''"
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg
  return `'${arg.replaceAll("'", `'\\''`)}'`
}

export function formatCommand(command: string, args: string[], platform: NodeJS.Platform = process.platform): string {
  const quoted = args.map((arg) => quoteArg(arg, platform))
  const program = /\s/.test(command) ? quoteArg(command, platform) : command
  return [program, ...quoted].join(' ')
}

export function fileExists(filePath: string): boolean {
  return existsSync(filePath)
}

const MISE_ENV_PREFIXES = ['XDG_', 'MISE_']

function isMiseEnvKey(key: string): boolean {
  return MISE_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))
}

// Only path/config-selection variables are ever recovered from the OS/shell
// environment. Never read MISE_* credentials such as MISE_GITHUB_TOKEN,
// MISE_GITLAB_TOKEN, MISE_HTTP_* auth settings, etc.
const RECOVERABLE_ENV_KEYS = new Set([
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'XDG_BIN_HOME',
  'XDG_CONFIG_DIRS',
  'XDG_DATA_DIRS',
  'MISE_DATA_DIR',
  'MISE_CONFIG_DIR',
  'MISE_CACHE_DIR',
  'MISE_STATE_DIR',
  'MISE_SHIMS_DIR',
  'MISE_INSTALLS_DIR',
  'MISE_GLOBAL_CONFIG_FILE',
  'MISE_GLOBAL_CONFIG_ROOT',
  'MISE_SYSTEM_CONFIG_FILE',
  'MISE_SYSTEM_DATA_DIR',
  'MISE_SYSTEM_CONFIG_DIR',
  'MISE_TRUSTED_CONFIG_PATHS',
  'MISE_IGNORED_CONFIG_PATHS',
  'MISE_ENV_FILE',
  'MISE_ENV',
  'MISE_DEFAULT_CONFIG_FILENAME',
  'MISE_DEFAULT_TOOL_VERSIONS_FILENAME',
])

export function isRecoverableMiseDirectoryKey(key: string): boolean {
  if (!RECOVERABLE_ENV_KEYS.has(key)) return false
  // Defense in depth: never recover anything token/secret-shaped.
  return !/(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|API_KEY|PRIVATE_KEY)/i.test(key)
}

export function parseRegistryMiseDirectories(
  output: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s{2,}([A-Za-z_][A-Za-z0-9_]*)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/)
    if (!match?.[1] || match[2] === undefined) continue
    const key = match[1]
    if (!isRecoverableMiseDirectoryKey(key)) continue
    result[key] = match[2].replace(/%([^%]+)%/g, (whole, name: string) => {
      const lookup = Object.entries({ ...baseEnv, ...result }).find(([candidate]) => candidate.toLowerCase() === name.toLowerCase())
      return lookup?.[1] ?? whole
    })
  }
  return result
}

/**
 * Orca withholds most of its own environment from plugin workers (to keep
 * secrets in it out of plugins). mise itself is configured through
 * XDG_* and MISE_* variables. To make mise use the user's real config, installs,
 * cache, shims and trust database, recover only the fixed allowlist of
 * non-secret directory/path variables above from the OS/shell environment.
 * Credential variables are never read or stored. Set `recoverMiseDirectories`
 * to false to stay strictly within the worker's own filtered environment.
 */
export async function discoverMiseEnvironment(options: { recoverDirectories?: boolean } = {}): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && isMiseEnvKey(key)) found[key] = value
  }
  if (options.recoverDirectories === false) return found
  const recovered: Record<string, string> = {}
  if (isWindows()) {
    const hives = [
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
      'HKCU\\Environment',
    ]
    for (const hive of hives) {
      try {
        const { stdout } = await runProcess('reg', ['query', hive], { timeoutMs: 3000, allowFailure: true })
        Object.assign(recovered, parseRegistryMiseDirectories(stdout, { ...process.env, ...recovered }))
      } catch {
        // the registry may be unavailable in a restricted environment
      }
    }
  } else {
    try {
      const parent = process.ppid
      if (process.platform === 'linux') {
        const raw = await readFile(`/proc/${parent}/environ`, 'utf8')
        for (const entry of raw.split('\0')) {
          const equals = entry.indexOf('=')
          if (equals <= 0) continue
          const key = entry.slice(0, equals)
          if (isRecoverableMiseDirectoryKey(key)) recovered[key] = entry.slice(equals + 1)
        }
      } else if (process.platform === 'darwin') {
        const { stdout } = await runProcess('ps', ['eww', '-p', String(parent)], { timeoutMs: 3000, allowFailure: true })
        for (const match of stdout.matchAll(/(?:^|\s)([A-Za-z_][A-Za-z0-9_]*)=([^\s]*)/g)) {
          if (match[1] && match[2] !== undefined && isRecoverableMiseDirectoryKey(match[1])) recovered[match[1]] = match[2]
        }
      }
    } catch {
      // the parent environment may be unavailable in a restricted environment
    }
  }
  for (const [key, value] of Object.entries(recovered)) {
    if (found[key] === undefined) found[key] = value
  }
  return found
}
