import type { OrcaWorkerApi } from 'orca/worker'
import { formatCommand, locateCommand } from './process'
import type { WorkspaceInfo } from './types'

export type TerminalHandle = { terminalId: string; command: string }

export async function openTerminal(
  orca: OrcaWorkerApi,
  workspace: WorkspaceInfo,
  title: string,
  command: string
): Promise<TerminalHandle> {
  if (!workspace.local) {
    throw new Error(`Workspace "${workspace.name}" is not on this machine`)
  }
  if (!orca.host.has('terminal.create')) {
    throw new Error('This Orca version cannot open terminals from a plugin')
  }
  const { terminalId } = await orca.host.call('terminal.create', {
    workspaceId: workspace.id,
    title,
    command,
  })
  // Bring the terminal the person asked for to the front when Orca supports it.
  try {
    if (orca.host.has('terminal.focus')) {
      await orca.host.call('terminal.focus', { terminalId })
    }
  } catch {
    // background terminal is fine
  }
  return { terminalId, command }
}

export async function openTerminalProgram(
  orca: OrcaWorkerApi,
  workspace: WorkspaceInfo,
  title: string,
  program: string,
  args: string[]
): Promise<TerminalHandle> {
  return openTerminal(orca, workspace, title, formatCommand(program, args))
}

export function interactiveShell(): string {
  if (process.platform === 'win32') {
    return locateCommand('pwsh') ?? locateCommand('powershell') ?? process.env.ComSpec ?? 'cmd.exe'
  }
  return process.env.SHELL || (locateCommand('bash') ? 'bash' : '/bin/sh')
}

export function shellAssignments(env: Record<string, string>, includePath: boolean): string {
  const entries = Object.entries(env).filter(([key]) => includePath || key.toLowerCase() !== 'path')
  if (entries.length === 0) return ''
  if (process.platform === 'win32') {
    return entries
      .map(([key, value]) => `$env:${key} = '${value.replaceAll("'", "''")}'`)
      .join('; ')
  }
  return entries
    .map(([key, value]) => `export ${key}='${value.replaceAll("'", `'\\''`)}'`)
    .join('; ')
}

export function unsetAssignment(key: string): string {
  if (process.platform === 'win32') return `Remove-Item Env:${key} -ErrorAction SilentlyContinue`
  return `unset ${key}`
}

export async function openExternal(url: string): Promise<boolean> {
  // Worker-side fallback for command palette actions: use the platform opener.
  const { spawn } = await import('node:child_process')
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return false
    if (process.platform === 'win32') {
      spawn('explorer.exe', [parsed.toString()], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [parsed.toString()], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [parsed.toString()], { detached: true, stdio: 'ignore' }).unref()
    }
    return true
  } catch {
    return false
  }
}
