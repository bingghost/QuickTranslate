import { browser } from 'wxt/browser';
import { translateLocally, LocalTranslationError, type LanguagePair } from '../translation/local';
import { isSelectionTransfer, transferPrefix, type SelectionTransfer } from '../translation/selection-transfer';
import { originalState, type PageCommand } from '../translation/page-state';

const selectionMenu = 'translate-selection';
const pageMenu = 'translate-page';

export default defineBackground(() => {
  const translations = new Map<string, AbortController>();
  const jobKey = (sender: Browser.runtime.MessageSender, requestId: string) =>
    `${sender.documentId ?? sender.tab?.id ?? 'extension'}:${requestId}`;
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: selectionMenu, title: '翻译选中文字', contexts: ['selection'] });
    browser.contextMenus.create({
      id: pageMenu, title: '翻译此页', contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*'],
    });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;
    if (info.menuItemId === pageMenu) {
      void pageCommand(tab.id, { type: 'page:start' }).then((state) => {
        if (state.error === restrictedPage) return browser.runtime.openOptionsPage();
      }).catch(() => {});
      return;
    }
    if (info.menuItemId !== selectionMenu || !info.selectionText?.trim()) return;
    const text = info.selectionText.trim().slice(0, 4_000);
    void showSelection(tab.id, (info.pageUrl ?? tab.url ?? ''), info.frameId ?? 0, text)
      .catch(() => showInSettings({ text, reason: 'restricted' }))
      .catch(() => {});
  });

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id) return;
    if (message?.type === 'page:control' && sender.url?.startsWith(browser.runtime.getURL('/'))
      && Number.isInteger(message.tabId) && isPageCommand(message.command)) {
      void pageCommand(message.tabId, message.command).then(respond);
      return true;
    }
    if (message?.type === 'selection:settings' && sender.tab?.id && isSelectionTransfer(message.transfer)) {
      void showInSettings(message.transfer).then(() => respond(true), () => respond(false));
      return true;
    }
    if (message?.type === 'local:cancel' && typeof message.requestId === 'string') {
      translations.get(jobKey(sender, message.requestId))?.abort();
      respond(true);
      return;
    }
    if (message?.type !== 'local:translate') return;
    const { pair, texts } = message as { pair?: LanguagePair; texts?: string[] };
    if (!pair || typeof pair.sourceLanguage !== 'string' || typeof pair.targetLanguage !== 'string'
      || !Array.isArray(texts) || texts.length === 0 || texts.length > 32
      || !texts.every((text) => typeof text === 'string' && text.length <= 4_000)) {
      respond({ ok: false, code: 'INVALID_REQUEST' });
      return;
    }
    const key = typeof message.requestId === 'string' ? jobKey(sender, message.requestId) : undefined;
    if (key && translations.has(key)) {
      respond({ ok: false, code: 'INVALID_REQUEST' });
      return;
    }
    const controller = key ? new AbortController() : undefined;
    if (key && controller) translations.set(key, controller);
    void translateLocally(pair, texts, { signal: controller?.signal, partial: Boolean(key) }).then(
      (translations) => respond({ ok: true, translations }),
      (error: unknown) => respond({
        ok: false,
        code: controller?.signal.aborted ? 'CANCELLED' : error instanceof LocalTranslationError ? error.code : 'LOCAL_FAILED',
      }),
    ).finally(() => { if (key) translations.delete(key); });
    return true;
  });
});

async function showSelection(tabId: number, url: string, frameId: number, text: string) {
  if (frameId !== 0 || !/^https?:\/\//.test(url)) {
    await showInSettings({ text, reason: 'restricted' });
    return;
  }
  await sendToDocument(tabId, '/selection.js', { type: 'selection:show', text });
}

async function sendToDocument(tabId: number, file: '/selection.js' | '/page.js', message: unknown) {
  const [frame] = await browser.scripting.executeScript({ target: { tabId }, files: [file] });
  if (!frame?.documentId) throw new Error('No active document.');
  return browser.tabs.sendMessage(tabId, message, { documentId: frame.documentId });
}

const restrictedPage = '当前页面限制扩展访问，试试普通网页或划词试译。';

function isPageCommand(command: unknown): command is PageCommand {
  if (!command || typeof command !== 'object' || !('type' in command)) return false;
  return command.type === 'page:start' || command.type === 'page:status' || command.type === 'page:restore'
    || command.type === 'page:pause' || command.type === 'page:resume' || command.type === 'page:retry'
    || (command.type === 'page:mode' && 'mode' in command && ['bilingual', 'translation'].includes(String(command.mode)));
}

async function pageCommand(tabId: number, command: PageCommand) {
  try {
    if (command.type === 'page:start') return await sendToDocument(tabId, '/page.js', command);
    return await browser.tabs.sendMessage(tabId, command, { frameId: 0 });
  } catch {
    return command.type === 'page:start' ? { ...originalState, phase: 'failed', error: restrictedPage } : originalState;
  }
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
