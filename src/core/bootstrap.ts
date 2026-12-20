import {
  RuntimeState,
  MIN_MISE_VERSION_FOR_BOOTSTRAP,
  MIN_MISE_VERSION_FOR_BOOTSTRAP_PLAN,
  MIN_MISE_VERSION_FOR_PROJECT_CHECKS,
} from './runtime'
import type {
  BootstrapEntryView,
  BootstrapSectionView,
  MiseBootstrapPlan,
  MiseBootstrapStatus,
  MiseProjectChecksReport,
  WorkspaceInfo,
} from './types'

export const BOOTSTRAP_OK_STATES = new Set([
  'installed',
  'applied',
  'set',
  'ok',
  'cloned',
  'loaded',
  'active',
  'linked',
  'enabled',
  'running',
  'up-to-date',
  'up_to_date',
  'unchanged',
  'available',
])

export const BOOTSTRAP_NEUTRAL_STATES = new Set(['skipped', 'unavailable', 'unsupported', 'unknown'])

function resourceState(action: unknown): string {
  return action === 'noop' ? 'unchanged' : String(action ?? 'unknown')
}

function isPending(state: string): boolean {
  return !BOOTSTRAP_OK_STATES.has(state) && !BOOTSTRAP_NEUTRAL_STATES.has(state)
}

function makeEntry(
  label: string,
  description: string | undefined,
  tooltip: string | undefined,
  state: string,
  tablePath: string[],
  key: string
): BootstrapEntryView {
  return { label, description, tooltip, state, pending: isPending(state), tablePath, key }
}

function resourceEntries(resources: Array<Record<string, unknown>> | undefined, label: string): BootstrapSectionView | undefined {
  if (!resources?.length) return undefined
  const entries = resources.map((resource) => {
    const id = (resource.id ?? {}) as { kind?: string; name?: string }
    const kind = String(id.kind ?? 'resource')
    const name = String(id.name ?? '')
    const state = resourceState(resource.action)
    return makeEntry(
      name,
      typeof resource.current === 'string' ? resource.current : undefined,
      `${kind}: ${name}\nCurrent: ${String(resource.current ?? '')}\nDesired: ${String(resource.desired ?? '')}\nAction: ${state}`,
      state,
      kind === 'firewall' ? ['bootstrap', 'linux'] : kind === 'group' ? ['bootstrap', 'groups'] : kind === 'user' ? ['bootstrap', 'users'] : kind === 'directory' ? ['bootstrap', 'directories'] : [`bootstrap`, `${kind}s`],
      kind === 'firewall' ? 'firewall' : name
    )
  })
  return { label, pending: entries.filter((entry) => entry.pending).length, entries }
}

export function buildBootstrapSections(status: MiseBootstrapStatus): BootstrapSectionView[] {
  const sections: BootstrapSectionView[] = []
  const push = (section: BootstrapSectionView | undefined) => {
    if (section?.entries.length) sections.push(section)
  }
  if (status.secrets?.length) {
    const entries = status.secrets.map((raw) => {
      const secret = raw as { name?: string; env?: string; state?: string; description?: string }
      return makeEntry(secret.name ?? '', secret.env, `Secret: ${secret.name ?? ''}\nEnvironment variable: ${secret.env ?? ''}\nState: ${secret.state ?? ''}${secret.description ? `\n${secret.description}` : ''}`, secret.state ?? 'unknown', ['bootstrap', 'secrets'], secret.name ?? '')
    })
    push({ label: 'Secrets', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  push(resourceEntries(status.accounts, 'Accounts'))
  if (status.command_line_tools) {
    const clt = status.command_line_tools
    const state = clt.available === false ? 'unavailable' : clt.state
    push({
      label: 'Command Line Tools',
      pending: isPending(state) ? 1 : 0,
      entries: [makeEntry('Xcode Command Line Tools', clt.state, `State: ${clt.state}`, state, ['bootstrap', 'macos'], 'command_line_tools')],
    })
  }
  const packageEntries: BootstrapEntryView[] = []
  for (const [manager, info] of Object.entries(status.packages ?? {})) {
    for (const pkg of info.packages ?? []) {
      packageEntries.push(
        makeEntry(
          `${manager}:${pkg.package}`,
          pkg.installed_version || pkg.requested_version,
          `Package: ${manager}:${pkg.package}\nRequested version: ${pkg.requested_version}\nInstalled version: ${pkg.installed_version || '-'}\nState: ${pkg.state}`,
          info.available ? pkg.state : 'unavailable',
          ['bootstrap', 'packages'],
          `${manager}:${pkg.package}`
        )
      )
    }
  }
  if (packageEntries.length) push({ label: 'Packages', pending: packageEntries.filter((entry) => entry.pending).length, entries: packageEntries })
  push(resourceEntries(status.files, 'Files'))
  push(resourceEntries(status.services, 'Services'))
  push(resourceEntries(status.firewall, 'Firewall'))
  push(resourceEntries(status.compose, 'Compose'))
  if (status.repos?.length) {
    const entries = status.repos.map((raw) => {
      const repo = raw as { path_raw?: string; path?: string; url?: string; ref?: string | null; state?: string; reason?: string }
      return makeEntry(
        repo.path_raw ?? repo.path ?? '',
        [repo.ref, repo.state].filter(Boolean).join(' '),
        `Repo: ${repo.url ?? ''}\nPath: ${repo.path ?? ''}\nRef: ${repo.ref ?? '-'}\nState: ${repo.state ?? ''}${repo.reason ? `\nReason: ${repo.reason}` : ''}`,
        repo.state ?? 'unknown',
        ['bootstrap', 'repos'],
        repo.path_raw ?? repo.path ?? ''
      )
    })
    push({ label: 'Repos', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  const dotfiles = [...(status.dotfiles?.files ?? []), ...(status.dotfiles?.edits ?? [])]
  if (dotfiles.length) {
    const entries = dotfiles.map((raw) => {
      const dotfile = raw as { target?: string; source?: string; mode?: string; state?: string }
      return makeEntry(
        dotfile.target ?? '',
        [dotfile.mode, dotfile.state].filter(Boolean).join(' '),
        `Target: ${dotfile.target ?? ''}\nSource: ${dotfile.source ?? ''}\nMode: ${dotfile.mode ?? ''}\nState: ${dotfile.state ?? ''}`,
        dotfile.state ?? 'unknown',
        ['dotfiles'],
        dotfile.target ?? ''
      )
    })
    push({ label: 'Dotfiles', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  if (status.mise_shell_activate?.length) {
    const entries = status.mise_shell_activate.map((raw) => {
      const item = raw as { target?: string; shell?: string; path?: string; mode?: string; state?: string }
      return makeEntry(
        item.path ?? '',
        [item.mode, item.state].filter(Boolean).join(' '),
        `Shell: ${item.shell ?? ''}\nFile: ${item.path ?? ''}\nMode: ${item.mode ?? ''}\nState: ${item.state ?? ''}`,
        item.state ?? 'unknown',
        ['bootstrap', 'mise_shell_activate'],
        item.target ?? ''
      )
    })
    push({ label: 'Shell Activation', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  if (status.macos_defaults?.entries?.length) {
    const entries = status.macos_defaults.entries.map((raw) => {
      const item = raw as { domain?: string; key?: string; value?: unknown; current?: string | null; state?: string }
      const state = status.macos_defaults.available === false ? 'unavailable' : item.state ?? 'unknown'
      return makeEntry(
        `${item.domain ?? ''} ${item.key ?? ''}`,
        state,
        `Domain: ${item.domain ?? ''}\nKey: ${item.key ?? ''}\nWanted: ${JSON.stringify(item.value)}\nCurrent: ${item.current ?? '-'}\nState: ${state}`,
        state,
        ['bootstrap', 'macos', 'defaults'],
        item.key ?? ''
      )
    })
    push({ label: 'macOS Defaults', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  if (status.launchd?.agents?.length) {
    const entries = status.launchd.agents.map((raw) => {
      const item = raw as { name?: string; label?: string; path?: string; loaded?: boolean; state?: string }
      const state = status.launchd.available === false ? 'unavailable' : item.state ?? 'unknown'
      return makeEntry(
        item.name ?? '',
        state,
        `Agent: ${item.label ?? ''}\nPlist: ${item.path ?? ''}\nLoaded: ${item.loaded ?? ''}\nState: ${state}`,
        state,
        ['bootstrap', 'macos', 'launchd', 'agents'],
        item.name ?? ''
      )
    })
    push({ label: 'Launchd Agents', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  if (status.systemd?.units?.length) {
    const entries = status.systemd.units.map((raw) => {
      const item = raw as { name?: string; unit?: string; state?: string }
      const state = status.systemd.available === false ? 'unavailable' : item.state ?? 'unknown'
      return makeEntry(
        item.name ?? '',
        state,
        `Unit: ${item.unit ?? ''}\nState: ${state}${status.systemd.reason ? `\n(${status.systemd.reason})` : ''}`,
        state,
        ['bootstrap', 'linux', 'systemd', 'units'],
        item.name ?? ''
      )
    })
    push({ label: 'Systemd Units', pending: entries.filter((entry) => entry.pending).length, entries })
  }
  if (status.login_shell) {
    const raw = status.login_shell as { shell?: string; current?: string | null; user?: string; available?: boolean; state?: string }
    const state = raw.available ? raw.state ?? 'unknown' : 'unavailable'
    push({
      label: 'Login Shell',
      pending: isPending(state) ? 1 : 0,
      entries: [
        makeEntry(
          raw.shell ?? '',
          state,
          `Wanted: ${raw.shell ?? ''}\nCurrent: ${raw.current ?? '-'}\nUser: ${raw.user ?? ''}\nState: ${state}`,
          state,
          ['bootstrap', 'user'],
          'login_shell'
        ),
      ],
    })
  }
  return sections
}

export class BootstrapService {
  constructor(
    private readonly runtime: RuntimeState,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: WorkspaceInfo | null; root: string }>
  ) {}

  private async context(workspaceId?: string) {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return { workspace, root }
  }

  async status(workspaceId?: string): Promise<{
    supported: boolean
    planSupported: boolean
    sections: BootstrapSectionView[]
    status?: MiseBootstrapStatus
    plan?: MiseBootstrapPlan
    error?: string
  }> {
    const { workspace } = await this.context(workspaceId)
    const [supported, planSupported] = await Promise.all([
      this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_BOOTSTRAP),
      this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_BOOTSTRAP_PLAN),
    ])
    if (!supported) return { supported: false, planSupported: false, sections: [] }
    try {
      const result = await this.runtime.execMise(workspace, ['bootstrap', 'status', '--json'], { allowFailure: true, ttlSeconds: 10 })
      const text = result.stdout.trim()
      if (!text) return { supported, planSupported, sections: [], error: result.stderr.trim() || 'mise bootstrap status returned no output' }
      const status = JSON.parse(text) as MiseBootstrapStatus
      return { supported, planSupported, sections: buildBootstrapSections(status), status }
    } catch (error) {
      return { supported, planSupported, sections: [], error: error instanceof Error ? error.message : String(error) }
    }
  }

  actionArgs(action: 'run' | 'dryRun' | 'plan'): string[] {
    if (action === 'run') return ['bootstrap', '--yes']
    if (action === 'dryRun') return ['bootstrap', '--dry-run']
    return ['bootstrap', 'plan']
  }

  async runProjectChecks(workspaceId?: string): Promise<{ supported: boolean; report?: MiseProjectChecksReport; error?: string }> {
    const { workspace } = await this.context(workspaceId)
    const supported = await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_PROJECT_CHECKS)
    if (!supported) return { supported: false, error: 'Requires mise 2026.9.6 or later' }
    try {
      const result = await this.runtime.execMise(workspace, ['doctor', 'project', '--json'], { allowFailure: true, cache: false })
      const text = result.stdout.trim()
      if (!text) return { supported, error: result.stderr.trim() || 'mise doctor project returned no output' }
      return { supported, report: JSON.parse(text) as MiseProjectChecksReport }
    } catch (error) {
      return { supported, error: error instanceof Error ? error.message : String(error) }
    }
  }
}
