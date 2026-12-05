import { browser } from 'wxt/browser';
import { translateLocally, LocalTranslationError, type LanguagePair } from '../translation/local';
import { isSelectionTransfer, transferPrefix, type SelectionTransfer } from '../translation/selection-transfer';
import { originalState, type PageCommand } from '../translation/page-state';
import { getPreferences, httpOrigin, isSiteMode, sitePrefix, type SiteMode } from '../translation/settings';
import { getSiteMode, syncSites } from '../translation/site-access';
import { nativeRequest } from '../translation/native-helper';
import { allowedProvider, liveOfficialProvider } from '../translation/provider-settings';
import { memoryConsentKey, memoryOrigin, memorySample, memoryTranslate } from '../translation/mymemory';

const selectionMenu = 'translate-selection';
const pageMenu = 'translate-page';

export default defineBackground(() => {
  const translations = new Map<string, AbortController>();
  const jobKey = (sender: Browser.runtime.MessageSender, requestId: string) =>
    `${sender.documentId ?? sender.tab?.id ?? 'extension'}:${requestId}`;
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({ id: selectionMenu, title: '翻译选中文字', contexts: ['selection'] });
      browser.contextMenus.create({
        id: pageMenu, title: '翻译此页', contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*'],
      });
    }).catch(() => {});
    void syncSites().catch(() => {});
  });
  browser.runtime.onStartup.addListener(() => { void syncSites().catch(() => {}); });
  browser.permissions.onRemoved.addListener(() => { void syncSites().catch(() => {}); });
  browser.tabs.onRemoved.addListener((tabId) => { void browser.storage.session.remove(`tab-preference:${tabId}`); });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;
    if (info.menuItemId === pageMenu) {
      void pageCommand(tab.id, { type: 'page:start', expectedUrl: info.pageUrl }).then((state) => {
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
    if (message?.type === 'mymemory:test' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
      void translateWithMemory({ sourceLanguage: 'en', targetLanguage: 'zh' }, [memorySample])
        .then(respond, () => respond({ ok: false, code: 'NETWORK' }));
      return true;
    }
    if (message?.type === 'native:request' && sender.url?.startsWith(browser.runtime.getURL('/'))
      && (message.operation === 'hello' || message.operation === 'openSettings'
        || (message.operation === 'credentialStatus' && ['deepl', 'openai', 'claude'].includes(message.provider))
        || (message.operation === 'testProvider' && liveOfficialProvider(message.provider)))) {
      const operation = message.operation;
      const provider = message.provider;
      void Promise.resolve().then(async () => {
        if (operation === 'testProvider') {
          const payload = await allowedProvider(provider);
          return payload ? nativeRequest(operation, payload) : { ok: false, code: 'PROVIDER_CONSENT_REQUIRED' };
        }
        return nativeRequest(operation, { provider });
      }).then(respond, () => respond({ ok: false, code: 'HELPER_UNAVAILABLE' }));
      return true;
    }
    if (message?.type === 'translation:preferences') {
      void getPreferences(sender.tab?.id).then(respond, () => respond(undefined));
      return true;
    }
    if (message?.type === 'selection:site-mode') {
      void getSiteMode(sender.url).then(respond, () => respond('manual'));
      return true;
    }
    if (message?.type === 'selection:set-site-mode' && sender.url?.startsWith(browser.runtime.getURL('/'))
      && Number.isInteger(message.tabId) && isSiteMode(message.mode) && httpOrigin(message.origin) === message.origin) {
      void updateSiteMode(message.tabId, message.mode, message.origin).then(() => respond(true), () => respond(false));
      return true;
    }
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
    if (message?.type !== 'local:translate' && message?.type !== 'translation:run') return;
    const { pair, texts } = message as { pair?: LanguagePair; texts?: string[] };
    const engine = message.type === 'local:translate' ? 'local' : message.engine;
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
    void Promise.resolve().then(async () => {
      if (engine === 'local') {
        const translations = await translateLocally(pair, texts, { signal: controller?.signal, partial: message.wholePage === true });
        return { ok: true, translations };
      }
      if (liveOfficialProvider(engine)) {
        const payload = await allowedProvider(engine);
        return payload ? nativeRequest('translate', { ...payload, ...pair, texts }, controller?.signal)
          : { ok: false, code: 'PROVIDER_CONSENT_REQUIRED' };
      }
      if (engine === 'mymemory') {
        if (message.wholePage || texts.length !== 1) return { ok: false, code: 'MEMORY_SHORT_ONLY' };
        return translateWithMemory(pair, texts, controller?.signal);
      }
      return { ok: false, code: 'PROVIDER_UNAVAILABLE' };
    }).then(
      respond,
      (error: unknown) => respond({
        ok: false,
        code: controller?.signal.aborted ? 'CANCELLED' : error instanceof LocalTranslationError ? error.code : 'LOCAL_FAILED',
      }),
    ).finally(() => { if (key) translations.delete(key); });
    return true;
  });
});

async function translateWithMemory(pair: LanguagePair, texts: string[], signal?: AbortSignal) {
  const consent = (await browser.storage.local.get(memoryConsentKey))[memoryConsentKey] === true;
  if (!consent || !await browser.permissions.contains({ origins: [memoryOrigin] })) {
    return { ok: false, code: 'PROVIDER_CONSENT_REQUIRED' };
  }
  return memoryTranslate(texts[0]!, pair, { signal });
}

async function updateSiteMode(tabId: number, mode: SiteMode, expectedOrigin: string) {
  const origin = httpOrigin((await browser.tabs.get(tabId)).url);
  if (!origin || origin !== expectedOrigin) throw new Error('The tab left the selected site.');
  const key = sitePrefix + origin;
  const pattern = { origins: [origin + '/*'] };
  if (mode === 'manual') {
    await browser.storage.local.remove(key);
    await syncSites();
    // A browser policy or a pre-existing broader grant can keep the origin
    // available. The site setting still disables and unregisters auto-selection.
    await browser.permissions.remove(pattern).catch(() => false);
    return;
  }
  if (!await browser.permissions.contains(pattern)) throw new Error('Site permission was not granted.');
  await browser.storage.local.set({ [key]: mode });
  await syncSites();
  await browser.scripting.executeScript({ target: { tabId }, files: ['/selection.js'] });
}

async function showSelection(tabId: number, url: string, frameId: number, text: string) {
  if (frameId !== 0 || !/^https?:\/\//.test(url)) {
    await showInSettings({ text, reason: 'restricted' });
    return;
  }
  await sendToDocument(tabId, '/selection.js', { type: 'selection:show', text, expectedUrl: url });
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
