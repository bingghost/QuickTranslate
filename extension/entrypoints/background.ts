import { browser } from 'wxt/browser';
import { translateLocally, LocalTranslationError, type LanguagePair } from '../translation/local';
import { isSelectionTransfer, transferPrefix, type SelectionTransfer } from '../translation/selection-transfer';

const selectionMenu = 'translate-selection';

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: selectionMenu, title: '翻译选中文字', contexts: ['selection'] });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== selectionMenu || !tab?.id || !info.selectionText?.trim()) return;
    const text = info.selectionText.trim().slice(0, 4_000);
    void showSelection(tab.id, (info.pageUrl ?? tab.url ?? ''), info.frameId ?? 0, text)
      .catch(() => showInSettings({ text, reason: 'restricted' }))
      .catch(() => {});
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id) return;
    if (message?.type === 'selection:settings' && sender.tab?.id && isSelectionTransfer(message.transfer)) {
      void showInSettings(message.transfer).then(() => respond(true), () => respond(false));
      return true;
    }
    if (message?.type !== 'local:translate') return;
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

async function showSelection(tabId: number, url: string, frameId: number, text: string) {
  if (frameId !== 0 || !/^https?:\/\//.test(url)) {
    await showInSettings({ text, reason: 'restricted' });
    return;
  }
  const [frame] = await browser.scripting.executeScript({
    target: { tabId }, files: ['/selection.js'],
  });
  if (!frame?.documentId) throw new Error('No active document.');
  await browser.tabs.sendMessage(tabId, { type: 'selection:show', text }, { documentId: frame.documentId });
}

async function showInSettings(transfer: SelectionTransfer) {
  const token = crypto.randomUUID();
  const key = transferPrefix + token;
  // Keep selected text out of the URL. A new handoff also discards abandoned ones.
  const current = await browser.storage.session.getKeys();
  const obsolete = current.filter((name) => name.startsWith(transferPrefix)).slice(0, -15);
  if (obsolete.length) await browser.storage.session.remove(obsolete);
  await browser.storage.session.set({ [key]: transfer });
  await browser.tabs.create({ url: browser.runtime.getURL(`/options.html#${token}`) });
}
