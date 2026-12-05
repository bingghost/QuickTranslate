import { browser } from 'wxt/browser';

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
  for (const [value, label] of Object.entries(engineNames)) engine.add(new Option(label, value));
  for (const [value, label] of Object.entries(languageNames)) language.add(new Option(label, value));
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
  return value === 'manual' || value === 'button' || value === 'automatic';
}

export function engineNotice(engine: Engine, wholePage: boolean) {
  if (engine === 'local') return undefined;
  if (engine === 'mymemory') return wholePage ? 'MyMemory 用于短句。请切换整页翻译引擎。' : '请在设置页启用 MyMemory。';
  return '请在设置页配置此官方服务。';
}
