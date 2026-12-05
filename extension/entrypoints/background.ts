import { browser } from 'wxt/browser';
import { translateLocally, LocalTranslationError, type LanguagePair } from '../translation/local';

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.type !== 'local:translate') return;
    const { pair, texts } = message as { pair?: LanguagePair; texts?: string[] };
    if (!pair || typeof pair.sourceLanguage !== 'string' || typeof pair.targetLanguage !== 'string'
      || !Array.isArray(texts) || texts.length === 0 || texts.length > 32
      || !texts.every((text) => typeof text === 'string' && text.length <= 4_000)) {
      respond({ ok: false, code: 'INVALID_REQUEST' });
      return;
    }
    void translateLocally(pair, texts).then(
      (translations) => respond({ ok: true, translations }),
      (error: unknown) => respond({
        ok: false,
        code: error instanceof LocalTranslationError ? error.code : 'LOCAL_FAILED',
      }),
    );
    return true;
  });
});
