import { browser } from 'wxt/browser';
import { originalState, type PageCommand, type PageMode, type PageState } from '../../translation/page-state';
import {
  getPageMode, getPreferences, getSiteMode, httpOrigin, isSiteMode, options, pageModeNames, pagePrefix, readPreferences,
  selectionModeNames, selectors,
} from '../../translation/settings';

const start = document.querySelector<HTMLButtonElement>('#translate-page')!;
const pageMode = document.querySelector<HTMLSelectElement>('#page-mode')!;
const restore = document.querySelector<HTMLButtonElement>('#restore-page')!;
const pause = document.querySelector<HTMLButtonElement>('#pause-page')!;
const resume = document.querySelector<HTMLButtonElement>('#resume-page')!;
const retry = document.querySelector<HTMLButtonElement>('#retry-page')!;
const status = document.querySelector<HTMLParagraphElement>('#page-status')!;
const progress = document.querySelector<HTMLProgressElement>('#page-progress')!;
const engine = document.querySelector<HTMLSelectElement>('#tab-engine')!;
const language = document.querySelector<HTMLSelectElement>('#tab-target-language')!;
const mode = document.querySelector<HTMLSelectElement>('#site-mode')!;
const settingsStatus = document.querySelector<HTMLParagraphElement>('#popup-settings-status')!;
const activeTab = browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab);
const currentTab = activeTab.then((tab) => tab?.id);
selectors(engine, language);
options(mode, selectionModeNames);
options(pageMode, pageModeNames);
let siteOrigin: string | undefined;
let previousMode = 'manual';
let activeId: number | undefined;
let translating = false;

void activeTab.then(async (tab) => {
  activeId = tab?.id;
  siteOrigin = httpOrigin(tab?.url);
  const preferences = await getPreferences(activeId);
  engine.value = preferences.engine;
  language.value = preferences.targetLanguage;
  engine.disabled = language.disabled = activeId === undefined;
  if (siteOrigin) {
    mode.value = previousMode = await getSiteMode(siteOrigin);
    mode.disabled = false;
    const display = await getPageMode(siteOrigin);
    if (!translating) pageMode.value = display;
    pageMode.disabled = false;
  }
}).catch(() => { settingsStatus.textContent = '无法读取当前设置。'; });

async function saveTabPreferences() {
  if (activeId === undefined) return;
  const key = `tab-preference:${activeId}`;
  const preferences = readPreferences({ engine: engine.value, targetLanguage: language.value });
  try {
    await browser.storage.session.set({ [key]: preferences });
    settingsStatus.textContent = '此标签页下次翻译时使用新设置。';
  } catch {
    settingsStatus.textContent = '保存设置失败，请重试。';
  }
}

engine.addEventListener('change', () => { void saveTabPreferences(); });
language.addEventListener('change', () => { void saveTabPreferences(); });
mode.addEventListener('change', async () => {
  const chosen = mode.value;
  if (activeId === undefined || !siteOrigin || !isSiteMode(chosen)) return;
  mode.disabled = true;
  try {
    if (!await browser.runtime.sendMessage({
      type: 'selection:set-site-mode', tabId: activeId, mode: chosen, origin: siteOrigin,
    })) {
      throw new Error('Site mode update failed.');
    }
    previousMode = chosen;
    settingsStatus.textContent = '本站划词设置已保存。';
  } catch {
    settingsStatus.textContent = '无法保存本站划词设置，请重试。';
  } finally {
    mode.value = previousMode;
    mode.disabled = false;
  }
});

function render(state: PageState) {
  start.disabled = state.phase === 'running';
  restore.disabled = state.phase === 'idle' || state.total === 0;
  translating = state.phase !== 'idle';
  if (translating) pageMode.value = state.mode;
  pause.hidden = state.phase !== 'running';
  resume.hidden = state.phase !== 'paused';
  retry.hidden = state.phase !== 'failed' || !state.total;
  progress.hidden = state.phase === 'idle' || state.total === 0;
  progress.max = state.total || 1;
  progress.value = state.completed;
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
pause.addEventListener('click', () => { void command({ type: 'page:pause' }); });
resume.addEventListener('click', () => { void command({ type: 'page:resume' }); });
retry.addEventListener('click', () => { void command({ type: 'page:retry' }); });
// The choice is kept for this site and applied to the translation on screen, if there is one.
pageMode.addEventListener('change', () => {
  if (!siteOrigin) return;
  void browser.storage.local.set({ [pagePrefix + siteOrigin]: pageMode.value }).catch(() => {});
  void command({ type: 'page:mode', mode: pageMode.value as PageMode });
});
void command({ type: 'page:status' });

document.querySelector('#open-settings')?.addEventListener('click', () => {
  void browser.runtime.openOptionsPage();
});
