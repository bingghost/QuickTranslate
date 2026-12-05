import { browser } from 'wxt/browser';
import { getDefaults, preferenceKey, readPreferences, selectors } from '../../translation/settings';

const preferences = document.querySelector<HTMLFormElement>('#preferences')!;
const defaultEngine = document.querySelector<HTMLSelectElement>('#default-engine')!;
const defaultLanguage = document.querySelector<HTMLSelectElement>('#default-target-language')!;
const settingsStatus = document.querySelector<HTMLParagraphElement>('#preferences-status')!;
const preferenceFields = preferences.querySelector('fieldset')!;
selectors(defaultEngine, defaultLanguage);
void getDefaults().then((saved) => {
  defaultEngine.value = saved.engine;
  defaultLanguage.value = saved.targetLanguage;
}).catch(() => { settingsStatus.textContent = '无法读取默认设置。'; })
  .finally(() => { preferenceFields.disabled = false; });
preferences.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const saved = readPreferences({ engine: defaultEngine.value, targetLanguage: defaultLanguage.value });
    await browser.storage.local.set({ [preferenceKey]: saved });
    settingsStatus.textContent = '默认设置已保存。';
  } catch {
    settingsStatus.textContent = '保存失败，请重试。';
  }
});
