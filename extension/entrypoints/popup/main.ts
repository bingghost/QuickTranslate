import { browser } from 'wxt/browser';
import { originalState, type PageCommand, type PageMode, type PageState } from '../../translation/page-state';

const start = document.querySelector<HTMLButtonElement>('#translate-page')!;
const pageMode = document.querySelector<HTMLSelectElement>('#page-mode')!;
const restore = document.querySelector<HTMLButtonElement>('#restore-page')!;
const status = document.querySelector<HTMLParagraphElement>('#page-status')!;
const currentTab = browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab?.id);

function render(state: PageState) {
  start.disabled = state.phase === 'running';
  restore.disabled = pageMode.disabled = state.phase === 'idle' || state.total === 0;
  pageMode.value = state.mode;
  status.textContent = state.error ?? (state.phase === 'idle' ? '' : `已翻译 ${state.completed} / ${state.total} 段`);
}

async function command(action: PageCommand) {
  const tabId = await currentTab;
  if (!tabId) return;
  try {
    render(await browser.runtime.sendMessage({ type: 'page:control', tabId, command: action }) ?? originalState);
  } catch {
    render({ ...originalState, phase: 'failed', error: '无法读取当前页面状态。' });
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'page:progress') {
    void currentTab.then((tabId) => { if (sender.tab?.id === tabId) render(message.state); });
  }
});
start.addEventListener('click', () => { void command({ type: 'page:start' }); });
restore.addEventListener('click', () => { void command({ type: 'page:restore' }); });
pageMode.addEventListener('change', () => { void command({ type: 'page:mode', mode: pageMode.value as PageMode }); });
void command({ type: 'page:status' });

document.querySelector('#open-settings')?.addEventListener('click', () => {
  void browser.runtime.openOptionsPage();
});
