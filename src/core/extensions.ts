import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { RuntimeState } from './runtime'
import { isWindows } from './process'
import type { ToolsService } from './tools'
import type {
  ExtensionConfigPreview,
  ExtensionConfigReport,
  MiseConfig,
  MiseTool,
  WorkspaceInfo,
} from './types'
import { exists, writeText } from './workspace'

type GenerateContext = {
  tool: MiseTool
  workspace: WorkspaceInfo
  workspaceId: string | undefined
  useShims: boolean
  useSymLinks: boolean
  dirs: MiseConfig['dirs']
  shimMode: string | undefined
  runtime: RuntimeState
  tools: ToolsService
  envs: Array<{ name: string; value: string }>
}

type ExtensionDef = {
  extensionId: string
  toolNames: string[]
  custom?: boolean
  generate: (ctx: GenerateContext) => Promise<Record<string, unknown>>
}

type CustomBinaryConfig = {
  extensionId: string
  toolSources: string[]
  vscodeSetting: { key: string; subdirs?: string[]; asArray?: boolean }
  binName?: string
  supportsShims?: boolean
  supportsSymlinks?: boolean
}

type CustomFolderConfig = {
  extensionId: string
  toolSources: string[]
  vscodeSetting: { key: string; subdirs?: string[] }
  folderName: string
  sourceSubdirs?: string[]
  supportsSymlinks?: boolean
}

function removeWorkspacePrefix(target: string): string {
  for (const prefix of ['${workspaceFolder}/', '${workspaceFolder}\\']) {
    if (target.startsWith(prefix)) return target.slice(prefix.length)
  }
  return target
}

function appendSubdirs(basePath: string, subdirs?: string[]): string {
  return subdirs?.length ? path.join(basePath, ...subdirs) : basePath
}

async function configuredBinPath(
  ctx: GenerateContext,
  options: {
    configKey: string
    binName?: string
    useShims: boolean
    windowsShimOnlyEXE?: boolean
    windowsExtOptional?: boolean
    useSymLinks: boolean
    valueTransformer?: (value: string) => unknown
  }
): Promise<Record<string, unknown>> {
  let result = ''
  const binName = options.binName ?? ctx.tool.name
  if (options.useShims) {
    let shimPath = path.join(ctx.dirs.shims, binName)
    if (isWindows()) {
      const mode = ctx.shimMode?.trim()
      if (mode === 'file' && options.windowsShimOnlyEXE !== false) return {}
      shimPath += mode === 'file' ? '.cmd' : '.exe'
    }
    if (!existsSync(shimPath)) return {}
    result = shimPath
  } else {
    const bin = await ctx.tools.which(ctx.workspaceId, binName)
    if (!bin) return {}
    result = bin
  }
  if (options.useSymLinks) {
    const ext = path.extname(result)
    const symName = isWindows() ? `${binName}${ext}` : binName
    result = await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, symName, result, 'file')
  }
  if (isWindows() && options.windowsExtOptional) result = result.replace(/\.[^/\\.]+$/, '')
  if (options.valueTransformer) return { [options.configKey]: options.valueTransformer(result) }
  return { [options.configKey]: result }
}

const simple = (
  extensionId: string,
  toolNames: string[],
  configKey: string,
  options: { binName?: string; useShims?: boolean; useSymLinks?: boolean; windowsShimOnlyEXE?: boolean; windowsExtOptional?: boolean; transform?: (value: string) => unknown } = {}
): ExtensionDef => ({
  extensionId,
  toolNames,
  generate: (ctx) =>
    configuredBinPath(ctx, {
      configKey,
      binName: options.binName,
      useShims: options.useShims ?? ctx.useShims,
      useSymLinks: options.useSymLinks ?? ctx.useSymLinks,
      windowsShimOnlyEXE: options.windowsShimOnlyEXE,
      windowsExtOptional: options.windowsExtOptional,
      valueTransformer: options.transform,
    }),
})

const javaExtension = (extensionId: string, key: string): ExtensionDef => ({
  extensionId,
  toolNames: ['java'],
  generate: async (ctx) => ({
    [key]: ctx.useSymLinks
      ? await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, 'java', ctx.tool.install_path, 'dir')
      : await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool),
  }),
})

const folderExtension = (extensionId: string, toolNames: string[], folderName: string, key: string): ExtensionDef => ({
  extensionId,
  toolNames,
  generate: async (ctx) => {
    const folderPath = ctx.useSymLinks
      ? await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, folderName, ctx.tool.install_path, 'dir')
      : await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool)
    return { [key]: removeWorkspacePrefix(folderPath) }
  },
})

const SUPPORTED_EXTENSIONS: ExtensionDef[] = [
  {
    extensionId: 'ms-python.python',
    toolNames: ['python'],
    generate: async (ctx) => {
      const virtualEnv = ctx.envs.find((env) => env.name === 'VIRTUAL_ENV')
      if (virtualEnv) {
        const root = ctx.workspace.path
        return { 'python.defaultInterpreterPath': root ? virtualEnv.value.replace(root, '${workspaceFolder}') : virtualEnv.value }
      }
      return configuredBinPath(ctx, {
        configKey: 'python.defaultInterpreterPath',
        useShims: false,
        useSymLinks: ctx.useSymLinks,
      })
    },
  },
  simple('denoland.vscode-deno', ['deno'], 'deno.path', { useSymLinks: false, windowsExtOptional: true }),
  {
    extensionId: 'charliermarsh.ruff',
    toolNames: ['ruff'],
    generate: async (ctx) => ({
      ...(await configuredBinPath(ctx, {
        configKey: 'ruff.path',
        binName: 'ruff',
        useShims: ctx.useShims,
        useSymLinks: ctx.useSymLinks,
        valueTransformer: (bin) => [bin],
      })),
      ...(await configuredBinPath(ctx, {
        configKey: 'ruff.interpreter',
        binName: 'python',
        useShims: ctx.useShims,
        useSymLinks: ctx.useSymLinks,
        valueTransformer: (bin) => [bin],
      })),
    }),
  },
  {
    extensionId: 'golang.go',
    toolNames: ['go'],
    generate: async (ctx) => {
      const goBin = await configuredBinPath(ctx, {
        configKey: 'go.alternateTools',
        useShims: ctx.useShims,
        useSymLinks: ctx.useSymLinks,
        windowsShimOnlyEXE: true,
        windowsExtOptional: true,
      })
      const dlv = await configuredBinPath(ctx, {
        configKey: 'go.alternateTools',
        binName: 'dlv',
        useShims: ctx.useShims,
        useSymLinks: ctx.useSymLinks,
        windowsShimOnlyEXE: true,
      })
      const gopls = await configuredBinPath(ctx, {
        configKey: 'go.alternateTools',
        binName: 'gopls',
        useShims: ctx.useShims,
        useSymLinks: ctx.useSymLinks,
        windowsShimOnlyEXE: true,
      })
      const goPath = goBin['go.alternateTools'] as string | undefined
      let goRoot: string | null = null
      let alternateGoPath = goPath
      if (!ctx.useShims && goPath) {
        if (ctx.useSymLinks) {
          goRoot = await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, 'goRoot', ctx.tool.install_path, 'dir')
        } else {
          const stableRoot = await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool)
          const relative = path.relative(ctx.tool.install_path, goPath)
          if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
            goRoot = stableRoot
            alternateGoPath = path.join(stableRoot, relative)
          } else {
            goRoot = ctx.tool.install_path
          }
        }
      }
      const alternateTools: Record<string, string> = {}
      if (alternateGoPath) alternateTools.go = alternateGoPath
      if (typeof dlv['go.alternateTools'] === 'string') alternateTools.dlv = dlv['go.alternateTools']
      if (typeof gopls['go.alternateTools'] === 'string') alternateTools.gopls = gopls['go.alternateTools']
      const result: Record<string, unknown> = { 'go.alternateTools': alternateTools }
      if (goRoot) result['go.goroot'] = goRoot
      return result
    },
  },
  simple('oven.bun-vscode', ['bun'], 'bun.runtime'),
  javaExtension('oracle.oracle-java', 'jdk.jdkhome'),
  javaExtension('redhat.java', 'java.jdt.ls.java.home'),
  javaExtension('vscjava.vscode-gradle', 'java.import.gradle.java.home'),
  javaExtension('salesforce.salesforcedx-vscode-apex', 'salesforcedx-vscode-apex.java.home'),
  simple('timonwong.shellcheck', ['shellcheck'], 'shellcheck.executablePath'),
  simple('ms-vscode.js-debug', ['node'], 'debug.javascript.defaultRuntimeExecutable', {
    windowsShimOnlyEXE: false,
    windowsExtOptional: true,
    transform: (bin) => ({ 'pwa-node': bin }),
  }),
  simple('vscode.php-language-features', ['php', 'vfox:version-fox/vfox-php'], 'php.validate.executablePath', { binName: 'php', useSymLinks: false }),
  simple('xdebug.php-debug', ['php', 'vfox:version-fox/vfox-php'], 'php.debug.executablePath', { binName: 'php', useSymLinks: false }),
  simple('julialang.language-julia', ['julia'], 'julia.executablePath', { useShims: false }),
  {
    extensionId: 'pgourlain.erlang',
    toolNames: ['erlang'],
    generate: async (ctx) => {
      const bin = path.join(
        ctx.useSymLinks ? ctx.tool.install_path : await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool),
        'bin'
      )
      return {
        'erlang.erlangPath': ctx.useSymLinks
          ? await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, 'erlang', bin, 'dir')
          : bin,
      }
    },
  },
  folderExtension('Dart-Code.dart-code', ['dart', 'http:dart', 'asdf:mise-plugins/mise-dart', 'vfox:version-fox/vfox-dart'], 'dart', 'dart.sdkPath'),
  folderExtension('dart-code.flutter', ['flutter', 'http:flutter', 'asdf:mise-plugins/mise-flutter', 'vfox:version-fox/vfox-flutter'], 'flutter', 'dart.flutterSdkPath'),
  simple('ziglang.vscode-zig', ['zig'], 'zig.path', { useShims: false, useSymLinks: false }),
  simple('ziglang.vscode-zig', ['zls', 'ubi:zigtools/zls', 'aqua:zigtools/zls'], 'zig.zls.path', { binName: 'zls', useShims: false, useSymLinks: false }),
  simple('signageos.signageos-vscode-sops', ['sops'], 'sops.binPath'),
  simple('joselitofilho.ginkgotestexplorer', ['ginkgo'], 'ginkgotestexplorer.ginkgoPath', { useShims: false, useSymLinks: false }),
  simple('bufbuild.vscode-buf', ['buf', 'aqua:bufbuild/buf', 'ubi:bufbuild/buf', 'asdf:truepay/asdf-buf'], 'buf.commandLine.path'),
  simple('biomejs.biome', ['biome', 'aqua:biomejs/biome'], 'biome.lsp.bin', { useSymLinks: false }),
  {
    extensionId: 'oxc.oxc-vscode',
    toolNames: ['oxlint', 'npm:oxlint', 'oxfmt', 'npm:oxfmt', 'tsgolint', 'npm:tsgolint', 'node'],
    generate: async (ctx) => {
      const result: Record<string, unknown> = {}
      const candidates: Array<[string, string]> = [
        ['oxc.path.oxfmt', 'oxfmt'],
        ['oxc.path.oxlint', 'oxlint'],
        ['oxc.path.tsgolint', 'tsgolint'],
        ['oxc.path.node', 'node'],
      ]
      for (const [key, binName] of candidates) {
        if (binName !== 'node' && !ctx.tool.name.includes(binName)) continue
        Object.assign(result, await configuredBinPath(ctx, { configKey: key, binName, useShims: ctx.useShims, useSymLinks: binName === 'node' ? ctx.useSymLinks : false }))
      }
      return result
    },
  },
  simple('bazelbuild.vscode-bazel', ['bazelisk', 'aqua:bazelbuild/bazelisk', 'npm:@bazel/bazelisk', 'asdf:josephtate/asdf-bazelisk'], 'bazel.executable', {
    binName: 'bazelisk',
    useShims: false,
    transform: removeWorkspacePrefix,
  }),
  simple('bazelbuild.vscode-bazel', ['buildifier', 'aqua:bazelbuild/buildtools/buildifier'], 'bazel.buildifierExecutable', {
    binName: 'buildifier',
    useShims: false,
    transform: removeWorkspacePrefix,
  }),
  {
    extensionId: 'swiftlang.swift-vscode',
    toolNames: ['swift'],
    generate: async (ctx) => {
      const base = ctx.useSymLinks ? ctx.tool.install_path : await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool)
      const binPath = path.join(base, 'usr', 'bin')
      return {
        'swift.path': ctx.useSymLinks
          ? await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, 'swift', binPath, 'dir')
          : binPath,
      }
    },
  },
  simple('Pkl.pkl-vscode', ['aqua:apple/pkl'], 'pkl.cli.path', { binName: 'pkl' }),
  simple('exiasr.hadolint', ['aqua:hadolint/hadolint'], 'hadolint.hadolintPath', { binName: 'hadolint', useSymLinks: false }),
  simple('astral-sh.ty', ['aqua:astral-sh/ty'], 'ty.path', { binName: 'ty', transform: (bin) => [bin] }),
  simple('foxundermoon.shell-format', ['aqua:mvdan/sh'], 'shellformat.path', { binName: 'shfmt' }),
  simple('sumneko.lua', ['aqua:LuaLS/lua-language-server'], 'Lua.misc.executablePath', { binName: 'lua-language-server', useSymLinks: false }),
  simple('twxs.cmake', ['aqua:Kitware/CMake'], 'cmake.cmakePath', { binName: 'cmake' }),
  simple('ms-dotnettools.vscode-dotnet-runtime', ['dotnet'], 'dotnetAcquisitionExtension.sharedExistingDotnetPath', { binName: 'dotnet' }),
  {
    extensionId: 'SonarSource.sonarlint-vscode',
    toolNames: ['java'],
    generate: async (ctx) => ({
      'sonarlint.ls.javaHome': await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool),
    }),
  },
  simple('Pkl.pkl-vscode', ['java'], 'pkl.lsp.java.path', { binName: 'java', useSymLinks: false }),
  simple('SonarSource.sonarlint-vscode', ['node'], 'sonarlint.pathToNodeExecutable', { binName: 'node', useSymLinks: false }),
]

function customBinaryDefs(value: unknown): ExtensionDef[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw): ExtensionDef[] => {
    if (!raw || typeof raw !== 'object') return []
    const config = raw as CustomBinaryConfig
    if (!config.extensionId || !Array.isArray(config.toolSources) || !config.vscodeSetting?.key) return []
    return [
      {
        extensionId: config.extensionId,
        toolNames: config.toolSources,
        custom: true,
        generate: async (ctx) => {
          const useShims = config.supportsShims !== false && ctx.useShims
          const useSymLinks = config.supportsSymlinks !== false && ctx.useSymLinks
          const result = await configuredBinPath(ctx, {
            configKey: config.vscodeSetting.key,
            useShims,
            useSymLinks,
            binName: config.binName || ctx.tool.name,
          })
          const key = config.vscodeSetting.key
          let value = result[key]
          if (typeof value === 'string' && config.vscodeSetting.subdirs?.length) {
            value = appendSubdirs(value, config.vscodeSetting.subdirs)
            result[key] = value
          }
          if (config.vscodeSetting.asArray && typeof value === 'string') result[key] = [value]
          return result
        },
      },
    ]
  })
}

function customFolderDefs(value: unknown): ExtensionDef[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw): ExtensionDef[] => {
    if (!raw || typeof raw !== 'object') return []
    const config = raw as CustomFolderConfig
    if (!config.extensionId || !Array.isArray(config.toolSources) || !config.vscodeSetting?.key || !config.folderName) return []
    return [
      {
        extensionId: config.extensionId,
        toolNames: config.toolSources,
        custom: true,
        generate: async (ctx) => {
          const useSymLinks = config.supportsSymlinks !== false && ctx.useSymLinks
          const sourcePath = appendSubdirs(
            useSymLinks ? ctx.tool.install_path : await ctx.tools.stableInstallPath(ctx.workspace, ctx.workspaceId, ctx.tool),
            config.sourceSubdirs
          )
          const folderPath = useSymLinks
            ? await ctx.tools.createSymlink(ctx.workspace, ctx.workspaceId, config.folderName, sourcePath, 'dir')
            : sourcePath
          return { [config.vscodeSetting.key]: appendSubdirs(folderPath, config.vscodeSetting.subdirs) }
        },
      },
    ]
  })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function deepMerge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const current = result[key]
    result[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value
  }
  return result
}

async function readSettingsJson(filePath: string): Promise<{ data: Record<string, unknown>; error?: string }> {
  if (!(await exists(filePath))) return { data: {} }
  const text = await readFile(filePath, 'utf8')
  if (!text.trim()) return { data: {} }
  try {
    const parsed = JSON.parse(text) as unknown
    return { data: isPlainObject(parsed) ? parsed : {}, error: isPlainObject(parsed) ? undefined : 'settings.json is not a JSON object' }
  } catch {
    return { data: {}, error: '.vscode/settings.json contains comments or invalid JSON; it was left untouched' }
  }
}

function isGlobalSource(filePath: string | undefined, configDir: string | undefined): boolean {
  if (!filePath) return false
  const normalized = path.resolve(filePath)
  if (configDir && normalized.startsWith(path.resolve(configDir) + path.sep)) return true
  return /(?:^|[\\/])\.config[\\/]mise[\\/]/.test(normalized) || /(?:^|[\\/])\.mise[\\/]/.test(normalized)
}

export async function configureExtensions(
  runtime: RuntimeState,
  tools: ToolsService,
  workspace: WorkspaceInfo,
  workspaceId: string | undefined,
  options: { write?: boolean; extensionId?: string; envs?: Array<{ name: string; value: string }> } = {}
): Promise<ExtensionConfigReport> {
  const root = runtime.workspaces.localPath(workspace)
  const symlinksFolder = runtime.settings.string('configureExtensionsSymLinksFolder').trim() || '.vscode/mise-tools'
  const write = options.write === true
  const useShims = runtime.settings.boolean('configureExtensionsUseShims')
  const useSymLinks = runtime.settings.boolean('configureExtensionsUseSymLinks')
  const warnings: string[] = []
  const extensions: ExtensionConfigPreview[] = []
  const excluded = new Set(runtime.settings.list('configureExtensionsAutomaticallyIgnoreList'))
  const included = runtime.settings.list('configureExtensionsAutomaticallyIncludeList')
  const includeAll = included.length === 0 || included.includes('all')
  const customBinary = runtime.settings.json<unknown>('customBinaryExtensions', [])
  const customFolder = runtime.settings.json<unknown>('customFolderExtensions', [])
  const defs = [...SUPPORTED_EXTENSIONS, ...customBinaryDefs(customBinary), ...customFolderDefs(customFolder)]

  let allTools: MiseTool[]
  try {
    allTools = await tools.list(workspaceId, { all: false, includeMonorepo: false })
  } catch (error) {
    return {
      supported: true,
      written: false,
      extensions: [],
      shimsRan: false,
      symlinksFolder,
      warnings: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
  const dirs = await runtime.miseDirs(workspace)
  const includeGlobal = runtime.settings.boolean('configureExtensionsIncludeGlobalTools')
  const configuredTools = includeGlobal ? allTools : allTools.filter((tool) => !isGlobalSource(tool.source?.path, dirs.config))
  const matchingDefs = defs.filter((def) => {
    if (excluded.has(def.extensionId)) return false
    if (!includeAll && !included.includes(def.extensionId)) return false
    if (options.extensionId && def.extensionId !== options.extensionId) return false
    return configuredTools.some((tool) => def.toolNames.includes(tool.name))
  })
  const shimMode = isWindows() ? await runtime.miseSetting(workspace, 'windows_shim_mode') : undefined
  const envs = options.envs ?? await (async () => {
    try {
      const raw = await runtime.execMiseJson<Record<string, string>>(workspace, ['env', '--json'])
      return Object.entries(raw ?? {}).map(([name, value]) => ({ name, value: String(value) }))
    } catch {
      return []
    }
  })()

  let shimsRan = false
  if (write && useShims) {
    try {
      await runtime.execMise(workspace, ['reshim'], { setMiseEnv: false, cache: false })
      runtime.invalidate()
      shimsRan = true
    } catch (error) {
      warnings.push(`mise reshim failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const settingsPath = path.join(root, '.vscode', 'settings.json')
  const { data: existingSettings, error: settingsError } = await readSettingsJson(settingsPath)
  if (settingsError) warnings.push(settingsError)
  const nextSettings: Record<string, unknown> = { ...existingSettings }
  const managedKey = `extensionManaged:${root}`
  const previouslyManaged = await runtime.storageGet<string[]>(managedKey, [])
  const nowManaged = new Set<string>()
  const updatedKeys: string[] = []
  const customSources = new Set(matchingDefs.flatMap((def) => def.toolNames))

  for (const def of matchingDefs) {
    const toolsForDef = configuredTools.filter((tool) => def.toolNames.includes(tool.name))
    for (const tool of toolsForDef) {
      try {
        const generated = await def.generate({
          tool,
          workspace,
          workspaceId,
          useShims,
          useSymLinks,
          dirs,
          shimMode,
          runtime,
          tools,
          envs,
        })
        const settings: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(generated)) {
          if (value === undefined || value === null) continue
          settings[key] = value
        }
        if (!Object.keys(settings).length) continue
        extensions.push({
          extensionId: def.extensionId,
          tool: tool.name,
          settings,
          updatedKeys: Object.keys(settings),
          custom: def.custom,
        })
        for (const [key, value] of Object.entries(settings)) {
          nextSettings[key] = isPlainObject(nextSettings[key]) && isPlainObject(value)
            ? deepMerge(nextSettings[key] as Record<string, unknown>, value as Record<string, unknown>)
            : value
          nowManaged.add(key)
          updatedKeys.push(key)
        }
      } catch (error) {
        warnings.push(`${def.extensionId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  // Remove keys this plugin wrote earlier when the tool or extension is gone.
  const miseDirs = [...Object.values(dirs).filter((dir): dir is string => Boolean(dir)), symlinksFolder]
  for (const key of previouslyManaged) {
    if (nowManaged.has(key)) continue
    const value = nextSettings[key]
    const managedPath =
      typeof value === 'string'
        ? miseDirs.some((dir) => value.includes(dir))
        : Array.isArray(value)
          ? value.some((entry) => typeof entry === 'string' && miseDirs.some((dir) => entry.includes(dir)))
          : false
    if (managedPath) {
      delete nextSettings[key]
      updatedKeys.push(key)
    }
  }

  if (runtime.settings.boolean('showCustomExtensionConfigWarnings')) {
    for (const def of matchingDefs.filter((entry) => entry.custom)) {
      if (!def.toolNames.some((source) => configuredTools.some((tool) => tool.name === source)) && !customSources.has(def.toolNames[0] ?? '')) {
        warnings.push(`${def.extensionId}: no current tool matches ${def.toolNames.join(', ')}`)
      }
    }
  }

  if (write) {
    if (settingsError) {
      // Do not overwrite a settings file we cannot parse: the user may have comments.
    } else if (updatedKeys.length || Object.keys(existingSettings).length || !(await exists(settingsPath))) {
      await writeText(settingsPath, `${JSON.stringify(nextSettings, null, 2)}\n`)
      await runtime.storageSet(managedKey, [...nowManaged])
    }
  }

  return {
    supported: true,
    written: write && !settingsError,
    settingsPath,
    extensions,
    shimsRan,
    symlinksFolder,
    warnings,
    updatedKeys: [...new Set(updatedKeys)],
  } as ExtensionConfigReport
}
