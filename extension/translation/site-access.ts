import { browser } from 'wxt/browser';
import { httpOrigin, isSiteMode, sitePrefix, type SiteMode } from './settings';

const registrationId = 'huayue-selection-sites';
let lastChange = Promise.resolve();

export function syncSites() {
  lastChange = lastChange.catch(() => {}).then(async () => {
    const modes = await browser.storage.local.get();
    const matches: string[] = [];
    const expired: string[] = [];
    for (const [key, mode] of Object.entries(modes)) {
      if (!key.startsWith(sitePrefix)) continue;
      const origin = httpOrigin(key.slice(sitePrefix.length));
      if (!origin || !isSiteMode(mode) || mode === 'manual') continue;
      const pattern = origin + '/*';
      if (await browser.permissions.contains({ origins: [pattern] })) matches.push(pattern);
      else expired.push(key);
    }
    if (expired.length) await browser.storage.local.remove(expired);
    const [existing] = await browser.scripting.getRegisteredContentScripts({ ids: [registrationId] });
    if (!matches.length) {
      if (existing) await browser.scripting.unregisterContentScripts({ ids: [registrationId] });
      return;
    }
    const configuration = {
      id: registrationId,
      matches,
      js: ['/selection.js'] as const,
      runAt: 'document_idle' as const,
      persistAcrossSessions: true,
    };
    if (existing) await browser.scripting.updateContentScripts([{ ...configuration, js: [...configuration.js] }]);
    else await browser.scripting.registerContentScripts([{ ...configuration, js: [...configuration.js] }]);
  });
  return lastChange;
}

export async function getSiteMode(tabUrl?: string): Promise<SiteMode> {
  const origin = httpOrigin(tabUrl);
  if (!origin) return 'manual';
  const key = sitePrefix + origin;
  const stored = (await browser.storage.local.get(key))[key];
  if (!isSiteMode(stored) || stored === 'manual') return 'manual';
  return await browser.permissions.contains({ origins: [origin + '/*'] }) ? stored : 'manual';
}
