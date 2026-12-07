import { defineConfig } from 'wxt';
import { name, version } from './product';

// Public key for a stable unpacked Chrome ID. No private key is distributed.
const developmentKey =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuoE1mhrG0xfwkELX4JPui3puHZKvESHcQaoVS+UGXjd5SjmU88s+xvy8ZIErUoNHhFMcJrn7q1rrGOZB0HhmQe3ql7WWAG9NVRrCsabKqInNCxWW0NDmwdg3xjUhPQr5bB3cIscmzlJy67ewKIL50SpNtrQ5shmkkdhg6VEQRApN1a3Gd8Vsv7cF38iRDJzXHMr2DNG6DCqXBhfZnoH+ygQLoWj33eUEcPQKvPk2AxUYieyYGKzGwNmTH93b/uG1mOeFXaGpk7lj304It5aO+4Gla7xXZrjVTu+JBbmVw/k7Spz2dOtz7frviJKoTcIC5fCZOYUu/byQ0+eDbz1cWQIDAQAB';

export default defineConfig({
  manifestVersion: 3,
  webExt: { disabled: true },
  zip: {
    name: 'huayue',
    artifactTemplate: '{{name}}-{{version}}-{{browser}}{{modeSuffix}}.zip',
  },
  manifest: {
    name,
    version,
    description: '划词与网页翻译',
    permissions: ['activeTab', 'contextMenus', 'scripting', 'storage', 'nativeMessaging'],
    host_permissions: ['http://*/*', 'https://*/*'],
    content_scripts: [{ matches: ['http://*/*', 'https://*/*'], js: ['selection.js'], run_at: 'document_idle' }],
    key: developmentKey,
  },
});
