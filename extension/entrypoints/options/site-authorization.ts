import { browser } from 'wxt/browser';
import { httpOrigin, isSiteMode } from '../../translation/settings';

export function renderSiteAuthorization(hash: string) {
  const params = new URLSearchParams(hash);
  const origin = httpOrigin(params.get('site') ?? undefined);
  const mode = params.get('mode');
  const tabId = Number(params.get('tab'));
  if (!origin || !isSiteMode(mode) || mode === 'manual' || !Number.isInteger(tabId) || tabId < 1) return;
  document.querySelector<HTMLElement>('#site-authorization')!.hidden = false;
  document.querySelector('#authorize-origin')!.textContent = origin;
  const button = document.querySelector<HTMLButtonElement>('#authorize-site')!;
  const feedback = document.querySelector('#authorize-status')!;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const granted = await browser.permissions.request({ origins: [origin + '/*'] });
      if (!granted) {
        feedback.textContent = '需要本站权限才能开启。';
        return;
      }
      const saved = await browser.runtime.sendMessage({ type: 'selection:set-site-mode', tabId, origin, mode });
      if (!saved) throw new Error('The site setting could not be saved.');
      feedback.textContent = '本站划词设置已保存。可以返回原网页。';
      history.replaceState(null, '', location.pathname);
    } catch {
      feedback.textContent = '保存失败，请返回网页后重新开启。';
    } finally {
      button.disabled = !location.hash;
    }
  });
}
