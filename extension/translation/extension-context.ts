import { browser } from 'wxt/browser';

// Reloading, updating or removing the extension leaves its scripts running in open pages
// with every extension API throwing. They check this before calling one, and stand down.
export function extensionAlive() {
  return Boolean(browser.runtime?.id);
}
