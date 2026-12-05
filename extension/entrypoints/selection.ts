import { browser } from 'wxt/browser';
import { chromeLanguage, detectSource } from '../translation/local';
import type { SelectionTransfer } from '../translation/selection-transfer';

const runtime = globalThis as typeof globalThis & { huayueSelectionInstalled?: boolean };

export default defineUnlistedScript(() => {
  if (runtime.huayueSelectionInstalled) return;
  runtime.huayueSelectionInstalled = true;
  let closeCard: (() => void) | undefined;
  browser.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== browser.runtime.id || message?.type !== 'selection:show' || typeof message.text !== 'string') return;
    closeCard?.();
    closeCard = showCard(message.text);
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
      :host{all:initial;position:fixed;z-index:2147483647;display:block;width:min(320px,calc(100vw - 24px));
        font:14px/1.5 system-ui,sans-serif;color:#17211b;color-scheme:light}
      section{padding:12px;background:#fbfdf8;border:1px solid #b4c5ad;border-radius:10px;box-shadow:0 8px 28px #15201b26}
      header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px}
      p{margin:8px 0;overflow-wrap:anywhere;white-space:pre-wrap;max-height:190px;overflow:auto}
      button{font:inherit;padding:3px 8px;background:#edf5e9;border:1px solid #b4c5ad;border-radius:5px;color:inherit;cursor:pointer}
      [hidden]{display:none}
    </style>
    <section role="dialog" aria-label="划阅翻译">
      <header><strong>划阅 · 本机翻译</strong><button type="button" id="close" aria-label="关闭">×</button></header>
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

  function position() {
    const padding = 12;
    const bottom = anchor?.bottom ?? padding;
    const below = bottom + 8;
    const y = below + host.offsetHeight <= innerHeight - padding
      ? below : (anchor?.top ?? innerHeight) - host.offsetHeight - 8;
    host.style.left = `${Math.max(padding, Math.min(anchor?.left ?? innerWidth, innerWidth - host.offsetWidth - padding))}px`;
    host.style.top = `${Math.max(padding, y)}px`;
  }

  function close() {
    revision += 1;
    host.remove();
    window.removeEventListener('keydown', escape, true);
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') close();
  }

  async function attempt() {
    const current = ++revision;
    retry.hidden = settings.hidden = copy.hidden = true;
    result.textContent = '正在翻译…';
    position();
    try {
      const sourceLanguage = await detectSource(text) ?? await detectSource(context)
        ?? (document.documentElement.lang ? chromeLanguage(document.documentElement.lang) : undefined);
      if (revision !== current) return;
      const targetLanguage = 'zh';
      transfer = { text, sourceLanguage, targetLanguage };
      if (!sourceLanguage) {
        transfer.reason = 'language';
        result.textContent = '无法确认原文语言，请在设置页选择。';
        settings.hidden = false;
        return;
      }
      const response = await browser.runtime.sendMessage({
        type: 'local:translate', pair: { sourceLanguage, targetLanguage }, texts: [text],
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
      result.textContent = response?.code === 'UNSUPPORTED_LANGUAGE' ? '本机翻译不支持这组语言。' : '翻译失败，请重试。';
      retry.hidden = false;
    } catch {
      if (revision === current) {
        result.textContent = '翻译失败，请重试。';
        retry.hidden = false;
      }
    } finally {
      if (revision === current) position();
    }
  }

  root.querySelector('#close')!.addEventListener('click', close);
  window.addEventListener('keydown', escape, true);
  retry.addEventListener('click', () => { void attempt(); });
  settings.addEventListener('click', async () => {
    const opened = await browser.runtime.sendMessage({ type: 'selection:settings', transfer }).catch(() => false);
    if (!opened) result.textContent = '打开设置失败，请从工具栏打开划阅。';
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
