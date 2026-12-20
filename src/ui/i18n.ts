import { atom, env, read, set, settings, storage, type Disposable } from 'orca'
import {
  localeFromTag,
  normalizeLanguageSetting,
  resolveLanguage,
  translate,
  translatePlural,
  translateString,
  type LanguageSetting,
  type Locale,
} from '../i18n'

/** The active catalog for this panel run. */
export const localeAtom = atom<Locale>('en')
/** The person's choice (auto by default, so it follows Orca/computer language). */
export const languageSettingAtom = atom<LanguageSetting>('language', 'auto', { persist: 'plugin' })

function detectedLocale(): string {
  try {
    if (env.locale) return env.locale
  } catch {
    // not available outside a frame
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  } catch {
    // ignore
  }
  return 'en'
}

export function applyDetectedLocale(setting: LanguageSetting): void {
  set(languageSettingAtom, setting)
  const locale = resolveLanguage(setting, detectedLocale())
  set(localeAtom, locale)
  // Share Orca's UI locale with the worker so auto mode matches Orca exactly,
  // even when the Orca language differs from the OS language.
  void storage.set('uiLocale', locale).catch(() => undefined)
}

/** Call once from the panel setup. Reads the plugin `language` setting and follows changes. */
export async function initI18n(): Promise<Disposable | undefined> {
  // Paint the right language immediately; settings arrive on the next tick.
  set(localeAtom, resolveLanguage('auto', detectedLocale()))
  let dispose: Disposable | undefined
  try {
    const values = await settings.get()
    applyDetectedLocale(normalizeLanguageSetting(values.language))
    dispose = settings.onDidChange(() => {
      void settings.get().then((next) => applyDetectedLocale(normalizeLanguageSetting(next.language))).catch(() => undefined)
    })
  } catch {
    // mock/check hosts may not expose settings; env.locale above is enough
  }
  return dispose
}

export async function setLanguage(next: LanguageSetting): Promise<string | null> {
  applyDetectedLocale(next)
  try {
    await settings.set('language', next)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

export function currentLocale(): Locale {
  return read(localeAtom)
}

/** Translate an English template with named {placeholders}. */
export function tr(key: string, params?: Record<string, unknown>): string {
  return translate(read(localeAtom), key, params)
}

/** Translate an English string (exact or {placeholder} pattern), leaving unknown text as-is. */
export function trString(text: string): string {
  return translateString(read(localeAtom), text)
}

/** English plural-aware translation; Chinese uses the plural template for all counts. */
export function plural(one: string, other: string, count: number, params?: Record<string, unknown>): string {
  return translatePlural(read(localeAtom), one, other, count, params)
}

export { localeFromTag, normalizeLanguageSetting, resolveLanguage }
export type { LanguageSetting, Locale }
