import type { LanguagePair } from './local';

export const memoryOrigin = 'https://api.mymemory.translated.net/*';
export const memoryConsentKey = 'mymemory:consent';
export const memorySample = 'The browser translates this paragraph on demand.';
const languageTag = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/;

export async function memoryTranslate(text: string, pair: LanguagePair, options: {
  signal?: AbortSignal;
  request?: typeof fetch;
} = {}) {
  text = text.trim();
  if (new TextEncoder().encode(text).length > 500) return { ok: false, code: 'INPUT_TOO_LARGE' };
  if (!text || ![pair.sourceLanguage, pair.targetLanguage].every((tag) => languageTag.test(tag))) {
    return { ok: false, code: 'UNSUPPORTED_LANGUAGE' };
  }
  if (pair.sourceLanguage === pair.targetLanguage) return { ok: true, translations: [text] };
  const language = (code: string) => code === 'zh' ? 'zh-CN' : code === 'zh-Hant' ? 'zh-TW' : code;
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${language(pair.sourceLanguage)}|${language(pair.targetLanguage)}`);
  const timeout = AbortSignal.timeout(12_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let response;
  try {
    response = await (options.request ?? fetch)(url, {
      signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
  } catch {
    return { ok: false, code: options.signal?.aborted ? 'CANCELLED' : timeout.aborted ? 'TIMEOUT' : 'NETWORK' };
  }
  if (response.status === 429) return { ok: false, code: 'RATE_LIMITED' };
  if (!response.ok) return { ok: false, code: 'PROVIDER_UNAVAILABLE' };
  try {
    const result = await response.json();
    if (result.quotaFinished === true) return { ok: false, code: 'QUOTA_EXCEEDED' };
    if (Number(result.responseStatus) === 429) return { ok: false, code: 'RATE_LIMITED' };
    const translated = result.responseData?.translatedText;
    if (Number(result.responseStatus) !== 200 || typeof translated !== 'string' || !translated.trim()
      || translated.length > 8_000) return { ok: false, code: 'INVALID_RESPONSE' };
    return { ok: true, translations: [translated] };
  } catch {
    return { ok: false, code: 'INVALID_RESPONSE' };
  }
}
