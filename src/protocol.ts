// The panel <-> worker contract, declared once. Both src/panel.tsx and
// src/worker.ts type-check against it.
import type {
  AffectedTaskChoice,
  BootstrapSectionView,
  ConfigProblem,
  DaemonAction,
  DaemonsState,
  DashboardData,
  EnvView,
  ExtensionConfigReport,
  LockfileReport,
  LogLine,
  MiseAffectedSelection,
  MiseBootstrapPlan,
  MiseProject,
  MiseProjectChecksReport,
  MiseProjectsData,
  MiseSettingView,
  MiseToolInfo,
  MiseToolUpdate,
  MiseVersionInfo,
  MiseUpdateInfo,
  ProjectEntryView,
  RegistryEntry,
  TaskCacheInfo,
  TaskGraphNode,
  TaskInfo,
  TaskSummary,
  TaskTemplateInfo,
  TaskTemplateRef,
  TaskValidation,
  ToolAction,
  ToolJobView,
  ToolSearchResult,
  ToolView,
  WorkspaceInfo,
} from './core/types'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Workspace, binary, version and the counts shown on the overview. */
    'mise.dashboard': { input: { workspaceId?: string }; output: DashboardData }
    /** Slow overview counts (tools/tasks/env/daemons/bootstrap); loaded after the panel paints. */
    'mise.dashboard.counts': { input: { workspaceId?: string }; output: { counts: DashboardData['counts'] } }
    /** Approves or revokes a mise binary located inside the workspace. */
    'mise.binary.approve': {
      input: { workspaceId?: string; approve: boolean; binaryPath?: string }
      output: { ok: boolean; mise?: DashboardData['mise'] }
    }
    /** Runs `mise trust` for the config files of the workspace. */
    'mise.workspace.trust': {
      input: { workspaceId?: string }
      output: { trusted: string[]; errors: string[]; message: string }
    }
    /** Opens a file in Orca's editor. */
    'mise.open': {
      input: { workspaceId?: string; path: string; line?: number; column?: number }
      output: { opened: boolean; message: string }
    }
    /** Clears the worker's in-memory command cache. */
    'mise.refresh': { input: { workspaceId?: string }; output: { ok: true } }

    // Tools
    'mise.tools.list': {
      input: { workspaceId?: string; all?: boolean; includeMonorepo?: boolean }
      output: { tools: ToolView[]; updatedAt: number }
    }
    'mise.tools.info': {
      input: { workspaceId?: string; name: string }
      output: {
        info: MiseToolInfo | null
        website?: string
        bins?: string[]
        binPaths?: string[]
        error?: string
      }
    }
    'mise.tools.registry': {
      input: { workspaceId?: string; query?: string; limit?: number }
      output: { entries: RegistryEntry[]; total: number }
    }
    'mise.tools.search': {
      input: { workspaceId?: string; query: string }
      output: { results: ToolSearchResult[] }
    }
    'mise.tools.remoteVersions': {
      input: { workspaceId?: string; tool: string; yes?: boolean }
      output: { versions: string[]; needsTrust?: boolean; error?: string }
    }
    'mise.tools.outdated': {
      input: { workspaceId?: string; bump?: boolean }
      output: { tools: MiseToolUpdate[] }
    }
    'mise.tools.action': {
      input: {
        workspaceId?: string
        action: ToolAction
        tool?: string
        version?: string
        file?: string
        global?: boolean
        path?: string
        dryRun?: boolean
        bump?: boolean
        args?: string[]
      }
      output: { terminalId?: string; command?: string; message: string; ok: boolean }
    }
    'mise.tools.jobStart': {
      input: {
        workspaceId?: string
        action: ToolAction
        tool?: string
        version?: string
        file?: string
        global?: boolean
        path?: string
        dryRun?: boolean
        bump?: boolean
        args?: string[]
      }
      output: { job: ToolJobView }
    }
    'mise.tools.jobs': {
      input: { workspaceId?: string }
      output: { jobs: ToolJobView[] }
    }
    'mise.tools.lockfile': { input: { workspaceId?: string; bump?: boolean }; output: LockfileReport }

    // Tasks
    'mise.tasks.list': {
      input: {
        workspaceId?: string
        includeHidden?: boolean
        includeTemplates?: boolean
        includeValidation?: boolean
      }
      output: {
        tasks: TaskSummary[]
        validation?: TaskValidation
        templates?: TaskTemplateInfo[]
        monorepo: boolean
        supported: boolean
        error?: string
      }
    }
    'mise.tasks.info': {
      input: { workspaceId?: string; name: string }
      output: {
        info: TaskInfo | null
        cache?: TaskCacheInfo | null
        template?: TaskTemplateInfo | null
        error?: string
      }
    }
    'mise.tasks.run': {
      input: {
        workspaceId?: string
        name: string
        args?: string[]
        runFlags?: string[]
        watch?: boolean
        cache?: 'default' | 'off' | 'force'
      }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.tasks.explainCache': {
      input: { workspaceId?: string; name: string }
      output: { output: string; cacheKey?: string; error?: string }
    }
    'mise.tasks.cache': {
      input: { workspaceId?: string }
      output: { tasks: TaskCacheInfo[] }
    }
    'mise.tasks.clearCache': {
      input: { workspaceId?: string; name: string }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.tasks.createToml': {
      input: {
        workspaceId?: string
        name: string
        description?: string
        run?: string
        depends?: string[]
        usage?: string
        hide?: boolean
        file?: string
      }
      output: { path: string; message: string }
    }
    'mise.tasks.createFile': {
      input: {
        workspaceId?: string
        name: string
        description?: string
        run?: string
        usage?: string
        shebang?: string
        dir?: string
      }
      output: { path: string; message: string }
    }
    'mise.tasks.graph': {
      input: { workspaceId?: string; includeHidden?: boolean }
      output: { projects: MiseProject[]; tasks: TaskGraphNode[]; available: boolean }
    }
    'mise.tasks.affected': {
      input: { workspaceId?: string; base?: string }
      output: {
        selection?: MiseAffectedSelection
        choices: AffectedTaskChoice[]
        error?: string
        supported: boolean
      }
    }
    'mise.tasks.runAffected': {
      input: { workspaceId?: string; task: string; base?: string }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.tasks.validate': {
      input: { workspaceId?: string }
      output: { validation?: TaskValidation; supported: boolean; error?: string }
    }
    'mise.tasks.templateRefs': {
      input: { workspaceId?: string; name: string }
      output: { template?: TaskTemplateInfo; references: TaskTemplateRef[] }
    }

    // Environment
    'mise.env.list': {
      input: { workspaceId?: string; includeMonorepo?: boolean }
      output: {
        envs: EnvView[]
        pathValue?: string
        unparsed: string[]
        projects?: Array<{ root: string; label: string; envs: EnvView[] }>
      }
    }
    'mise.env.definition': {
      input: { workspaceId?: string; name: string; source?: string }
      output: { opened: boolean; message: string }
    }
    'mise.env.set': {
      input: { workspaceId?: string; file?: string; name: string; value: string }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.env.applyToTerminals': {
      input: { workspaceId?: string }
      output: { updated: number; message: string }
    }
    'mise.env.openTerminal': {
      input: { workspaceId?: string }
      output: { terminalId?: string; command: string; message: string }
    }

    // Daemons
    'mise.daemons.list': { input: { workspaceId?: string }; output: DaemonsState }
    'mise.daemons.action': {
      input: {
        workspaceId?: string
        action: Exclude<DaemonAction, 'startGroup' | 'stopGroup' | 'restartGroup'>
        daemonId?: string
      }
      output: {
        terminalId?: string
        command?: string
        message: string
        url?: string
        state?: DaemonsState
      }
    }
    'mise.daemons.groupAction': {
      input: {
        workspaceId?: string
        action: 'startGroup' | 'stopGroup' | 'restartGroup'
        name: string
        kind: 'mise' | 'pitchfork'
      }
      output: { terminalId?: string; command?: string; message: string; state?: DaemonsState }
    }
    'mise.daemons.all': {
      input: { workspaceId?: string; action: 'start' | 'stop' }
      output: { terminalId?: string; command?: string; message: string; state?: DaemonsState }
    }

    // Bootstrap
    'mise.bootstrap.status': {
      input: { workspaceId?: string }
      output: {
        supported: boolean
        planSupported: boolean
        sections: BootstrapSectionView[]
        status?: unknown
        plan?: MiseBootstrapPlan
        error?: string
      }
    }
    'mise.bootstrap.action': {
      input: { workspaceId?: string; action: 'run' | 'dryRun' | 'plan' }
      output: { terminalId?: string; command?: string; message: string }
    }

    // Projects
    'mise.projects.list': {
      input: { workspaceId?: string }
      output: MiseProjectsData & { error?: string }
    }
    'mise.projects.addScanDir': {
      input: { workspaceId?: string; path: string }
      output: { scanDirectories: string[]; message?: string }
    }
    'mise.projects.removeScanDir': {
      input: { workspaceId?: string; path: string }
      output: { scanDirectories: string[]; message?: string }
    }
    'mise.projects.checks': {
      input: { workspaceId?: string }
      output: { supported: boolean; report?: MiseProjectChecksReport; error?: string }
    }

    // Settings and diagnostics
    'mise.settings.list': {
      input: { workspaceId?: string; query?: string }
      output: {
        settings: MiseSettingView[]
        version?: MiseVersionInfo
        update?: MiseUpdateInfo
        dirs?: Record<string, string | undefined>
        logs: LogLine[]
        features: Record<string, boolean>
      }
    }
    'mise.settings.edit': {
      input: { workspaceId?: string; key: string; value: string; file: string }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.settings.diagnostics': {
      input: { workspaceId?: string }
      output: {
        configProblems: ConfigProblem[]
        taskValidation?: TaskValidation
        unparsed: string[]
        supported: boolean
      }
    }
    'mise.settings.ignoreVersion': {
      input: { latest: string }
      output: { ok: true }
    }
    'mise.settings.doctor': {
      input: { workspaceId?: string }
      output: { output: string }
    }
    'mise.settings.fmt': {
      input: { workspaceId?: string }
      output: { terminalId?: string; command: string; message: string }
    }
    'mise.settings.selfUpdate': {
      input: { workspaceId?: string }
      output: { terminalId?: string; command: string; message: string; helpUrl?: string }
    }
    'mise.extensions.configure': {
      input: { workspaceId?: string; write?: boolean; extensionId?: string }
      output: ExtensionConfigReport
    }
    'mise.logs': { input: {}; output: { logs: LogLine[]; version?: MiseVersionInfo } }
  }

  interface PluginPanelEvents {
    /** Something the panel should reload, e.g. the focused workspace changed. */
    'mise.changed': { reason: string; workspaceId?: string }
    /** A command wants the panel to show a tab. */
    'mise.focusTab': {
      tab: 'tools' | 'tasks' | 'env' | 'daemons' | 'bootstrap' | 'projects' | 'settings'
    }
    /** A short message for the panel's notice area. */
    'mise.notice': {
      text: string
      tone: 'neutral' | 'success' | 'warning' | 'danger'
    }
    /** Daemon status changed in the background. */
    'mise.daemonsChanged': { state: DaemonsState }
    /** A background tool action started, produced output, or finished. */
    'mise.toolJob': { job: ToolJobView }
  }
}
