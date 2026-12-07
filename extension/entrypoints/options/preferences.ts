import { browser } from 'wxt/browser';
import {
  getDefaults, isPageMode, isSiteMode, options, pageModeKey, pageModeNames, preferenceKey, readPreferences,
  selectionModeKey, selectionModeNames, selectors,
} from '../../translation/settings';

const preferences = document.querySelector<HTMLFormElement>('#preferences')!;
const defaultEngine = document.querySelector<HTMLSelectElement>('#default-engine')!;
const defaultLanguage = document.querySelector<HTMLSelectElement>('#default-target-language')!;
const settingsStatus = document.querySelector<HTMLParagraphElement>('#preferences-status')!;
const preferenceFields = preferences.querySelector('fieldset')!;
const defaultMode = document.querySelector<HTMLSelectElement>('#default-selection-mode')!;
selectors(defaultEngine, defaultLanguage);
const defaultPageMode = document.querySelector<HTMLSelectElement>('#default-page-mode')!;
options(defaultMode, selectionModeNames);
options(defaultPageMode, pageModeNames);
defaultMode.value = 'button';
void getDefaults().then(async (saved) => {
  defaultEngine.value = saved.engine;
  defaultLanguage.value = saved.targetLanguage;
  const stored = await browser.storage.local.get([selectionModeKey, pageModeKey]);
  if (isSiteMode(stored[selectionModeKey])) defaultMode.value = stored[selectionModeKey];
  if (isPageMode(stored[pageModeKey])) defaultPageMode.value = stored[pageModeKey];
}).catch(() => { settingsStatus.textContent = '无法读取默认设置。'; })
  .finally(() => { preferenceFields.disabled = false; });
preferences.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const saved = readPreferences({ engine: defaultEngine.value, targetLanguage: defaultLanguage.value });
    await browser.storage.local.set({
      [preferenceKey]: saved, [selectionModeKey]: defaultMode.value, [pageModeKey]: defaultPageMode.value,
    });
    settingsStatus.textContent = '默认设置已保存。';
  } catch {
    settingsStatus.textContent = '保存失败，请重试。';
  }
});
