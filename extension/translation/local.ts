import { browser } from 'wxt/browser';

export type LanguagePair = { sourceLanguage: string; targetLanguage: string };
type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
type LocalErrorCode = 'UNSUPPORTED_LANGUAGE' | 'MODEL_NOT_READY' | 'LOCAL_UNAVAILABLE';

interface LocalSession {
  translate(text: string, options?: { signal: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface ChromeTranslator {
  availability(pair: LanguagePair): Promise<Availability>;
  create(options: LanguagePair & {
    signal?: AbortSignal;
    monitor?: (monitor: EventTarget) => void;
  }): Promise<LocalSession>;
}

export class LocalTranslationError extends Error {
  constructor(readonly code: LocalErrorCode, options?: ErrorOptions) {
    super(code, options);
  }
}

function platformTranslator() {
  return (globalThis as typeof globalThis & { Translator?: ChromeTranslator }).Translator;
}

export async function detectSource(text: string): Promise<string | undefined> {
  const sample = text.trim().slice(0, 2_000);
  if (!sample) return undefined;
  const result = await browser.i18n.detectLanguage(sample);
  const candidate = result.languages[0];
  if (!result.isReliable || !candidate || candidate.percentage < 70 || candidate.language === 'und') {
    return undefined;
  }
  return chromeLanguage(candidate.language);
}

export function chromeLanguage(language: string): string | undefined {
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

export async function localAvailability(pair: LanguagePair): Promise<Availability> {
  if (pair.sourceLanguage === pair.targetLanguage) return 'available';
  const translator = platformTranslator();
  return translator ? translator.availability(pair) : 'unavailable';
}

export async function translateLocally(
  pair: LanguagePair,
  texts: string[],
  options: { prepare?: boolean; progress?: (fraction: number) => void; signal?: AbortSignal; partial?: boolean } = {},
): Promise<Array<string | null>> {
  options.signal?.throwIfAborted();
  if (pair.sourceLanguage === pair.targetLanguage) return texts;

  const translator = platformTranslator();
  if (!translator) throw new LocalTranslationError('LOCAL_UNAVAILABLE');
  if (!options.prepare) {
    const status = await translator.availability(pair);
    if (status === 'unavailable') throw new LocalTranslationError('UNSUPPORTED_LANGUAGE');
    if (status !== 'available') throw new LocalTranslationError('MODEL_NOT_READY');
  }

  // In the preparation page call create() directly from the submit gesture.
  const session = await createSession(translator, pair, options);
  try {
    const results = [];
    for (const text of texts) {
      options.signal?.throwIfAborted();
      try {
        results.push(await session.translate(text, options.signal ? { signal: options.signal } : undefined));
      } catch (error) {
        if (!options.partial || options.signal?.aborted) throw error;
        results.push(null);
      }
    }
    return results;
  } finally {
    session.destroy();
  }
}

async function createSession(
  translator: ChromeTranslator,
  pair: LanguagePair,
  { signal, progress }: { signal?: AbortSignal; progress?: (fraction: number) => void },
) {
  try {
    return await translator.create({
      ...pair,
      signal,
      ...(progress && {
        monitor(changes: EventTarget) {
          changes.addEventListener('downloadprogress', (event) => {
            progress(Math.min(1, Math.max(0, (event as ProgressEvent).loaded)));
          });
        },
      }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new LocalTranslationError('MODEL_NOT_READY', { cause: error });
    }
    if (error instanceof DOMException && error.name === 'NotSupportedError') {
      throw new LocalTranslationError('UNSUPPORTED_LANGUAGE', { cause: error });
    }
    throw error;
  }
}
