import { browser } from 'wxt/browser';

document.querySelector('#open-settings')?.addEventListener('click', () => {
  void browser.runtime.openOptionsPage();
});
