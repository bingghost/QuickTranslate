import { browser } from 'wxt/browser';
import { chromeLanguage, detectSource } from '../translation/local';
import type { SelectionTransfer } from '../translation/selection-transfer';
import { defaultPreferences, engineNames, engineNotice, selectionModeKey, sitePrefix, type SiteMode } from '../translation/settings';
import { liveOfficialProvider, providerError } from '../translation/provider-settings';
import { samePageUrl } from '../translation/page-state';
import { translationRequestId } from '../translation/request-id';
import { extensionAlive } from '../translation/extension-context';

const runtime = globalThis as typeof globalThis & { huayueSelectionInstalled?: boolean };

export default defineUnlistedScript(() => {
  if (runtime.huayueSelectionInstalled) return;
  runtime.huayueSelectionInstalled = true;
  let card: { close: () => void; siteTriggered: boolean } | undefined;
  let siteMode: SiteMode = 'manual';
  let button: HTMLElement | undefined;
  let lastSelection = '';
  let generation = 0;
  let pageUrl = location.href;

  function clearButton() {
    button?.remove();
    button = undefined;
  }

  async function refreshMode() {
    if (!extensionAlive()) return;
    const current = ++generation;
    const mode = await browser.runtime.sendMessage({ type: 'selection:site-mode' }).catch(() => 'manual');
    if (current !== generation) return;
    if (mode !== siteMode && card?.siteTriggered) {
      card.close();
      card = undefined;
    }
    siteMode = mode;
    lastSelection = '';
    clearButton();
  }

  function openCard(text: string, siteTriggered = false) {
    clearButton();
    card?.close();
    card = { close: showCard(text), siteTriggered };
  }

  function resetSelection() {
    lastSelection = '';
    clearButton();
    card?.close();
    card = undefined;
  }

  function checkRoute() {
    if (!samePageUrl(location.href, pageUrl)) resetSelection();
    pageUrl = location.href;
  }

  function selectionChanged(event: Event) {
    if (!extensionAlive()) {
      resetSelection();
      return;
    }
    checkRoute();
    if (!event.isTrusted || siteMode === 'manual' || (event.target instanceof Element
      && event.target.closest('#huayue-selection,#huayue-selection-button,input,textarea,[contenteditable]:not([contenteditable=false])'))) return;
    const selection = window.getSelection();
    const chosen = selection?.toString().trim().slice(0, 4_000) ?? '';
    if (!chosen) {
      lastSelection = '';
      clearButton();
      return;
    }
    if (lastSelection === chosen) return;
    lastSelection = chosen;
    if (siteMode === 'automatic') {
      openCard(chosen, true);
      return;
    }
    clearButton();
    const bounds = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : undefined;
    if (!bounds) return;
    const host = document.createElement('div');
    host.id = 'huayue-selection-button';
    host.style.cssText = `position:fixed;z-index:2147483646;left:${Math.max(6, Math.min(bounds.right, innerWidth - 52))}px;top:${Math.max(6, Math.min(bounds.bottom + 6, innerHeight - 39))}px`;
    const shadow = host.attachShadow({ mode: 'open' });
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '译';
    trigger.setAttribute('aria-label', '翻译选中文字');
    trigger.style.cssText = 'width:32px;height:32px;padding:0;font:500 16px/1 system-ui,sans-serif;color:#fff;background:#c4402a;border:0;border-radius:8px;box-shadow:0 2px 8px #1f1d1a33;cursor:pointer';
    trigger.addEventListener('mousedown', (event) => event.preventDefault());
    trigger.addEventListener('click', (event) => {
      if (event.isTrusted) openCard(chosen, true);
    });
    shadow.append(trigger);
    document.documentElement.append(host);
    button = host;
  }

  document.addEventListener('pointerup', (event) => {
    if (event.button === 0) selectionChanged(event);
  });
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Shift' || (event.shiftKey && event.key.startsWith('Arrow'))) selectionChanged(event);
  });
  window.addEventListener('pagehide', resetSelection);
  window.addEventListener('popstate', checkRoute);
  window.navigation?.addEventListener('currententrychange', checkRoute);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ((sitePrefix + location.origin) in changes || selectionModeKey in changes)) void refreshMode();
  });
  void refreshMode();
  browser.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== browser.runtime.id || message?.type !== 'selection:show' || typeof message.text !== 'string') return;
    if (typeof message.expectedUrl !== 'string' || !samePageUrl(location.href, message.expectedUrl)) {
      reply(false);
      return;
    }
    openCard(message.text);
    reply(true);
  });
});

function showCard(text: string) {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  const anchor = range?.getBoundingClientRect();
  const nearby = range?.commonAncestorContainer;
  const parent = nearby?.nodeType === Node.ELEMENT_NODE ? nearby : nearby?.parentElement;
  const context = parent?.textContent?.trim().slice(0, 2_000) ?? '';
  const host = document.createElement('div');
  host.id = 'huayue-selection';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host{all:initial;position:fixed;z-index:2147483647;display:block;width:min(360px,calc(100vw - 24px));
        font:16px/1.5 system-ui,sans-serif;color-scheme:light dark;
        --surface:#fff;--text:#1f1d1a;--muted:#8a857d;--line:#1f1d1a1a;--hover:#1f1d1a0d}
      @media (prefers-color-scheme:dark){:host{--surface:#262422;--text:#eeece8;--muted:#85807a;--line:#eeece81a;--hover:#eeece80f}}
      section{padding:12px 16px;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:12px;
        box-shadow:0 8px 24px #1f1d1a29}
      header,footer{display:flex;align-items:center;gap:8px}
      header{justify-content:space-between;color:var(--muted);font-size:14px}
      strong{font-weight:500}
      p{margin:4px 0 8px;overflow-wrap:anywhere;white-space:pre-wrap;max-height:192px;overflow:auto}
      button{height:32px;padding:0 10px;font:inherit;font-size:14px;color:inherit;background:none;border:1px solid var(--line);
        border-radius:8px;cursor:pointer}
      button:hover{background:var(--hover)}
      button:focus-visible{outline:2px solid #c4402a;outline-offset:1px}
      #close{width:32px;margin-right:-8px;padding:0;font-size:18px;line-height:1;color:var(--muted);border-color:transparent}
      footer:not(:has(button:not([hidden]))){display:none}
      [hidden]{display:none}
    </style>
    <section role="dialog" aria-label="快译翻译">
      <header><strong>快译</strong><button type="button" id="close" aria-label="关闭">×</button></header>
      <p id="result" role="status"></p>
      <footer>
        <button type="button" id="retry" hidden>重试</button>
        <button type="button" id="settings" hidden>打开设置</button>
        <button type="button" id="copy" hidden>复制译文</button>
      </footer>
    </section>`;
  document.documentElement.append(host);
  const result = root.querySelector<HTMLParagraphElement>('#result')!;
  const retry = root.querySelector<HTMLButtonElement>('#retry')!;
  const settings = root.querySelector<HTMLButtonElement>('#settings')!;
  const copy = root.querySelector<HTMLButtonElement>('#copy')!;
  let transfer: SelectionTransfer = { text };
  let translation = '';
  let revision = 0;
  let requestId: string | undefined;

  function position() {
    const padding = 12;
    const bottom = anchor?.bottom ?? padding;
    const below = bottom + 8;
    const y = below + host.offsetHeight <= innerHeight - padding
      ? below : (anchor?.top ?? innerHeight) - host.offsetHeight - 8;
    host.style.left = `${Math.max(padding, Math.min(anchor?.left ?? innerWidth, innerWidth - host.offsetWidth - padding))}px`;
    host.style.top = `${Math.max(padding, y)}px`;
  }

  function cancelRequest() {
    if (!requestId || !extensionAlive()) return;
    void browser.runtime.sendMessage({ type: 'local:cancel', requestId }).catch(() => {});
    requestId = undefined;
  }

  function close() {
    revision += 1;
    cancelRequest();
    host.remove();
    window.removeEventListener('keydown', escape, true);
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') close();
  }

  async function attempt() {
    cancelRequest();
    const current = ++revision;
    retry.hidden = settings.hidden = copy.hidden = true;
    result.textContent = '正在翻译…';
    position();
    try {
      const preferences = await browser.runtime.sendMessage({ type: 'translation:preferences' }) ?? defaultPreferences;
      if (revision !== current) return;
      root.querySelector('strong')!.textContent = engineNames[preferences.engine as keyof typeof engineNames];
      const official = liveOfficialProvider(preferences.engine);
      const usesCloud = official || preferences.engine === 'mymemory';
      const notice = official ? undefined : engineNotice(preferences.engine, false);
      if (notice) {
        result.textContent = notice;
        settings.hidden = false;
        return;
      }
      const sourceLanguage = await detectSource(text) ?? await detectSource(context)
        ?? (document.documentElement.lang ? chromeLanguage(document.documentElement.lang) : undefined);
      if (revision !== current) return;
      const targetLanguage = preferences.targetLanguage;
      transfer = { text, sourceLanguage, targetLanguage };
      if (!sourceLanguage) {
        transfer.reason = 'language';
        result.textContent = '无法确认原文语言，请在设置页选择。';
        settings.hidden = false;
        return;
      }
      requestId = translationRequestId();
      const response = await browser.runtime.sendMessage({
        type: 'translation:run', requestId, engine: preferences.engine,
        pair: { sourceLanguage, targetLanguage }, texts: [text],
      });
      if (revision !== current) return;
      if (response?.ok && typeof response.translations?.[0] === 'string') {
        translation = response.translations[0];
        result.lang = targetLanguage;
        result.textContent = translation;
        copy.hidden = false;
        return;
      }
      if (response?.code === 'MODEL_NOT_READY' || response?.code === 'LOCAL_UNAVAILABLE') {
        transfer.reason = response.code === 'MODEL_NOT_READY' ? 'download' : 'local';
        result.textContent = transfer.reason === 'download' ? '请先在设置页准备语言包，再重试。' : '请在扩展设置页试译。';
        settings.hidden = false;
        retry.hidden = false;
        return;
      }
      result.textContent = usesCloud ? providerError(response?.code)
        : response?.code === 'UNSUPPORTED_LANGUAGE' ? '本机翻译不支持这组语言。' : '翻译失败，请重试。';
      settings.hidden = !usesCloud;
      retry.hidden = false;
    } catch {
      if (revision === current) {
        result.textContent = '翻译失败，请重试。';
        retry.hidden = false;
      }
    } finally {
      if (revision === current) {
        requestId = undefined;
        position();
      }
    }
  }

  root.querySelector('#close')!.addEventListener('click', close);
  window.addEventListener('keydown', escape, true);
  retry.addEventListener('click', () => { void attempt(); });
  settings.addEventListener('click', async () => {
    const opened = extensionAlive() && await browser.runtime.sendMessage({ type: 'selection:settings', transfer }).catch(() => false);
    if (!opened) result.textContent = '打开设置失败，请从工具栏打开快译。';
  });
  copy.addEventListener('click', async () => {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(translation);
      } else {
        const field = document.createElement('textarea');
        field.value = translation;
        root.append(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Copy failed.');
      }
      copy.textContent = '已复制';
    } catch {
      copy.textContent = '复制失败';
    }
  });
  void attempt();
  return close;
}
