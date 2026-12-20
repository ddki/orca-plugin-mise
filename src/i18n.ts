// Lightweight, dependency-free internationalization shared by the panel and the
// worker. English is the source language; every user-visible string is looked
// up in the catalogs by its English text (or an English template with
// {placeholders}). This keeps the UI code readable and makes missing
// translations fall back to English instead of breaking.
import { ZH } from './i18n-zh'

export type Locale = 'en' | 'zh-CN'
export type LanguageSetting = 'auto' | Locale

export const SUPPORTED_LANGUAGES: Array<{ value: LanguageSetting; label: string }> = [
  { value: 'auto', label: 'Auto (match Orca/computer language)' },
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
]

export function normalizeLanguageSetting(value: unknown): LanguageSetting {
  if (value === 'en' || value === 'zh-CN' || value === 'auto') return value
  if (typeof value === 'string') {
    const tag = value.trim().toLowerCase().replaceAll('_', '-')
    if (tag === 'auto' || tag === '' || tag === 'system') return 'auto'
    if (tag === 'en' || tag.startsWith('en-')) return 'en'
    if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN'
  }
  return 'auto'
}

/** BCP-47 tag → the closest catalog we ship. Any Chinese variant uses 简体中文 today. */
export function localeFromTag(tag: string | undefined | null): Locale {
  const normalized = (tag ?? '').trim().toLowerCase().replaceAll('_', '-')
  if (normalized === 'zh' || normalized.startsWith('zh-')) return 'zh-CN'
  return 'en'
}

export function resolveLanguage(setting: LanguageSetting, detectedTag: string | undefined | null): Locale {
  if (setting === 'en' || setting === 'zh-CN') return setting
  return localeFromTag(detectedTag)
}

/** The language of the machine/process, used by the worker (no Orca locale API there). */
export function detectSystemLocale(env: NodeJS.ProcessEnv = process.env): Locale {
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE']) {
    const value = env[key]
    if (value && /^zh(?:[_.-]|$)/i.test(value.trim())) return 'zh-CN'
  }
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale
    if (locale) return localeFromTag(locale)
  } catch {
    // Intl may be unavailable in a stripped runtime
  }
  return 'en'
}

export function formatTemplate(template: string, params?: Record<string, unknown>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name]
    return value === undefined || value === null ? whole : String(value)
  })
}

export function translate(locale: Locale, key: string, params?: Record<string, unknown>): string {
  if (locale === 'en') return formatTemplate(key, params)
  const target = ZH[key]
  return formatTemplate(target ?? key, params)
}

export function translatePlural(
  locale: Locale,
  one: string,
  other: string,
  count: number,
  params?: Record<string, unknown>
): string {
  const template = locale === 'en' ? (count === 1 ? one : other) : other
  let target = template
  if (locale === 'zh-CN') target = ZH[other] ?? ZH[one] ?? other
  return formatTemplate(target, { count, ...(params ?? {}) })
}

type CompiledPattern = { regex: RegExp; names: string[]; target: string }

let compiledPatterns: CompiledPattern[] | undefined

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function patterns(): CompiledPattern[] {
  if (compiledPatterns) return compiledPatterns
  compiledPatterns = Object.entries(ZH)
    .filter(([key]) => key.includes('{'))
    .map(([key, target]) => {
      const names: string[] = []
      let source = ''
      let cursor = 0
      for (const match of key.matchAll(/\{(\w+)\}/g)) {
        const index = match.index ?? 0
        source += escapeRegExp(key.slice(cursor, index))
        names.push(match[1] as string)
        source += '(.+?)'
        cursor = index + match[0].length
      }
      source += escapeRegExp(key.slice(cursor))
      return { regex: new RegExp(`^${source}$`), names, target }
    })
    // Prefer the patterns with the most literal text so `{count} tools` wins over `{count}`.
    .sort((a, b) => b.regex.source.length - a.regex.source.length)
  return compiledPatterns
}

const AROUND_WHITESPACE = /^(\s*)([\s\S]*?)(\s*)$/

/**
 * Translate a runtime string by exact match, then by templates such as
 * `Running: {command}`. Unknown strings pass through unchanged (English
 * fallback). Surrounding whitespace is preserved for JSX text fragments.
 */
export function translateString(locale: Locale, input: string): string {
  if (locale === 'en' || !input) return input
  const around = input.match(AROUND_WHITESPACE)
  if (!around) return input
  const lead = around[1] ?? ''
  const coreRaw = around[2] ?? ''
  const trail = around[3] ?? ''
  if (!coreRaw.trim()) return input
  const core = coreRaw.replace(/\s+/g, ' ').trim()
  const exact = ZH[core]
  if (exact !== undefined) return `${lead}${exact}${trail}`
  for (const pattern of patterns()) {
    const match = core.match(pattern.regex)
    if (!match) continue
    const values: Record<string, string> = {}
    pattern.names.forEach((name, index) => {
      values[name] = match[index + 1] ?? ''
    })
    return `${lead}${formatTemplate(pattern.target, values)}${trail}`
  }
  return input
}

const MESSAGE_FIELDS = new Set(['message', 'error', 'title', 'body', 'tooltip', 'text'])

/**
 * Translate the human-readable fields of a worker answer (or a command result)
 * without touching user data such as tool names, task descriptions or paths.
 */
export function localizeMessageFields<T>(value: T, locale: Locale): T {
  if (locale === 'en') return value
  if (typeof value === 'string') return translateString(locale, value) as T
  if (Array.isArray(value)) {
    return value.map((entry) => (entry && typeof entry === 'object' ? localizeMessageFields(entry, locale) : entry)) as T
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (typeof entry === 'string' && MESSAGE_FIELDS.has(key)) {
        result[key] = translateString(locale, entry)
      } else if (entry && typeof entry === 'object') {
        result[key] = localizeMessageFields(entry, locale)
      } else {
        result[key] = entry
      }
    }
    return result as T
  }
  return value
}
