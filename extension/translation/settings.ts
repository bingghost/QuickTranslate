import { browser } from 'wxt/browser';
import type { PageMode } from './page-state';

export const languageNames = {
  zh: '简体中文', 'zh-Hant': '繁體中文', en: '英语', ja: '日语', ko: '韩语',
  fr: '法语', de: '德语', es: '西班牙语', it: '意大利语', pt: '葡萄牙语',
  ru: '俄语', ar: '阿拉伯语', hi: '印地语', th: '泰语', vi: '越南语',
};

export const engineNames = {
  local: 'Chrome 本机翻译', deepl: 'DeepL 官方 API', openai: 'OpenAI 官方 API',
  claude: 'Claude 官方 API', mymemory: 'MyMemory 短句翻译',
};

export type Engine = keyof typeof engineNames;
export type Preferences = { engine: Engine; targetLanguage: string };
export type SiteMode = 'manual' | 'button' | 'automatic';
export const defaultPreferences: Preferences = { engine: 'local', targetLanguage: 'zh' };
export const preferenceKey = 'translationPreferences';
export const sitePrefix = 'site-mode:';
export const selectionModeKey = 'selectionMode';
export const selectionModeNames: Record<SiteMode, string> = { manual: '手动右键', button: '显示译按钮', automatic: '选中即译' };
export const pagePrefix = 'page-mode:';
export const pageModeKey = 'pageMode';
export const pageModeNames: Record<PageMode, string> = { bilingual: '双语对照', translation: '仅译文' };

export function readPreferences(value: unknown): Preferences {
  const saved = (value ?? {}) as Partial<Preferences>;
  return {
    engine: typeof saved.engine === 'string' && Object.hasOwn(engineNames, saved.engine) ? saved.engine : defaultPreferences.engine,
    targetLanguage: typeof saved.targetLanguage === 'string' && Object.hasOwn(languageNames, saved.targetLanguage)
      ? saved.targetLanguage : defaultPreferences.targetLanguage,
  };
}

export async function getDefaults(): Promise<Preferences> {
  return readPreferences((await browser.storage.local.get(preferenceKey))[preferenceKey]);
}

export async function getPreferences(tabId?: number): Promise<Preferences> {
  if (tabId !== undefined) {
    const key = `tab-preference:${tabId}`;
    const saved = (await browser.storage.session.get(key))[key];
    if (saved) return readPreferences(saved);
  }
  return getDefaults();
}

export function selectors(engine: HTMLSelectElement, language: HTMLSelectElement) {
  options(engine, engineNames);
  options(language, languageNames);
}

export function httpOrigin(value?: string) {
  try {
    const parsed = new URL(value ?? '');
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

export function isSiteMode(value: unknown): value is SiteMode {
  return typeof value === 'string' && Object.hasOwn(selectionModeNames, value);
}

export function isPageMode(value: unknown): value is PageMode {
  return typeof value === 'string' && Object.hasOwn(pageModeNames, value);
}

export function options(select: HTMLSelectElement, names: Record<string, string>) {
  for (const [value, label] of Object.entries(names)) select.add(new Option(label, value));
}

// What is saved for this site, otherwise what is chosen for all sites.
async function siteSetting<T>(url: string | undefined, prefix: string, common: string, valid: (value: unknown) => value is T) {
  const origin = httpOrigin(url);
  if (!origin) return undefined;
  const stored = await browser.storage.local.get([prefix + origin, common]);
  return [stored[prefix + origin], stored[common]].find(valid);
}

export async function getSiteMode(url?: string): Promise<SiteMode> {
  return httpOrigin(url) ? await siteSetting(url, sitePrefix, selectionModeKey, isSiteMode) ?? 'button' : 'manual';
}

export async function getPageMode(url?: string): Promise<PageMode> {
  return await siteSetting(url, pagePrefix, pageModeKey, isPageMode) ?? 'bilingual';
}

export function engineNotice(engine: Engine, wholePage: boolean) {
  if (engine === 'local') return undefined;
  if (engine === 'mymemory') return wholePage ? 'MyMemory 用于短句。请切换整页翻译引擎。' : undefined;
  return '请在设置页配置此官方服务。';
}
