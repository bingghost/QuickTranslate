import { browser } from 'wxt/browser';

type Guess = { language: string; confidence: number };

interface ChromeLanguageDetector {
  availability(): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  create(): Promise<{ detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>> }>;
}

let detector: ReturnType<ChromeLanguageDetector['create']> | undefined;

// Chrome's on-device LanguageDetector also ranks single words. Older Chrome versions, or
// pages whose permissions policy blocks it, fall back to chrome.i18n, which only answers
// for longer text.
async function guesses(text: string): Promise<Guess[]> {
  const sample = text.trim().slice(0, 2_000);
  if (!sample) return [];
  try {
    const model = await languageDetector();
    if (model) {
      return (await model.detect(sample)).map(({ detectedLanguage, confidence }) => ({ language: detectedLanguage, confidence }));
    }
  } catch {
    detector = undefined;
  }
  const result = await browser.i18n.detectLanguage(sample);
  return result.isReliable ? result.languages.map(({ language, percentage }) => ({ language, confidence: percentage / 100 })) : [];
}

async function languageDetector() {
  const api = (globalThis as typeof globalThis & { LanguageDetector?: ChromeLanguageDetector }).LanguageDetector;
  if (!api) return undefined;
  if (detector) return detector;
  const state = await api.availability();
  if (state === 'unavailable') return undefined;
  const model = api.create();
  model.catch(() => {});
  // A first create() starts the model download. Until it finishes, use the fallback.
  if (state !== 'available') return undefined;
  detector = model;
  return model;
}

export async function detectSource(text: string): Promise<string | undefined> {
  const [best] = await guesses(text);
  return best && best.confidence >= 0.7 ? chromeLanguage(best.language) : undefined;
}

// A word on a page in another language is often too short to detect with confidence.
// The surrounding text and page language only count if the selection is in their script.
export async function detectSelection(text: string, context: string, pageLanguage: string): Promise<string | undefined> {
  const own = (await guesses(text)).map(({ language, confidence }) => ({ language: chromeLanguage(language), confidence }))
    .filter((guess): guess is { language: string; confidence: number } => !!guess.language && usesScript(text, guess.language));
  if (own[0] && own[0].confidence >= 0.7) return own[0].language;
  const hints = [() => detectSource(context), async () => chromeLanguage(pageLanguage), async () => own.find(({ confidence }) => confidence >= 0.2)?.language];
  for (const hint of hints) {
    const language = await hint();
    if (language && usesScript(text, language)) return language;
  }
  return /\p{Script=Latn}/u.test(text) && !/(?!\p{Script=Latn})\p{L}/u.test(text) ? 'en' : undefined;
}

function usesScript(text: string, language: string) {
  if (!/\p{L}/u.test(text)) return true;
  const script = new Intl.Locale(language).maximize().script;
  switch (script) {
    case 'Hans': case 'Hant': return /\p{Script=Han}/u.test(text);
    case 'Jpan': return /[\p{Script=Han}\p{Script=Hira}\p{Script=Kana}]/u.test(text);
    case 'Kore': return /[\p{Script=Hang}\p{Script=Han}]/u.test(text);
    default: return !script || new RegExp(`\\p{Script=${script}}`, 'u').test(text);
  }
}

// Detectors report tags like `ar-Latn` or `zh-Hans`. The Translator wants the bare
// language, so a romanized tag is judged by its language's usual script.
export function chromeLanguage(language: string | undefined): string | undefined {
  if (!language || language === 'und') return undefined;
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(language);
  } catch {
    return undefined;
  }
  if (locale.language === 'zh') {
    return locale.script === 'Hant' || ['TW', 'HK', 'MO'].includes(locale.region ?? '') ? 'zh-Hant' : 'zh';
  }
  return locale.language;
}
