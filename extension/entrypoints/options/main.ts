import { browser } from 'wxt/browser';
import { detectSource, localAvailability, LocalTranslationError, translateLocally, type LanguagePair } from '../../translation/local';
import { isSelectionTransfer, transferPrefix } from '../../translation/selection-transfer';
import { getDefaults, httpOrigin, isSiteMode, languageNames, preferenceKey, readPreferences, selectors } from '../../translation/settings';
import type { NativeProvider, NativeReply } from '../../translation/native-helper';

const form = document.querySelector<HTMLFormElement>('#local-translation')!;
const fields = form.querySelector('fieldset')!;
const text = form.querySelector<HTMLTextAreaElement>('#source-text')!;
const source = form.querySelector<HTMLSelectElement>('#source-language')!;
const target = form.querySelector<HTMLSelectElement>('#target-language')!;
const submit = form.querySelector<HTMLButtonElement>('#local-submit')!;
const status = form.querySelector<HTMLParagraphElement>('#local-status')!;
const progress = form.querySelector<HTMLProgressElement>('#local-progress')!;
const result = form.querySelector<HTMLParagraphElement>('#local-result')!;
const helperStatus = document.querySelector('#helper-status')!;
const credentialStatus = document.querySelector<HTMLUListElement>('#credential-status')!;
const officialProviders: Array<[NativeProvider, string]> = [['deepl', 'DeepL'], ['openai', 'OpenAI'], ['claude', 'Claude']];

async function refreshCredentialStatus() {
  const results = await Promise.all(officialProviders.map(async ([provider, label]) => {
    const reply: NativeReply = await browser.runtime.sendMessage({ type: 'native:request', operation: 'credentialStatus', provider })
      .catch(() => ({ ok: false, code: 'HELPER_UNAVAILABLE' }));
    const item = document.createElement('li');
    const status = reply?.ok ? (reply.configured ? '已配置' : '未配置')
      : reply?.code === 'KEYCHAIN_LOCKED' ? '钥匙串已锁定' : '无法读取钥匙串状态';
    item.textContent = `${label} · ${status}`;
    return item;
  }));
  credentialStatus.replaceChildren(...results);
  credentialStatus.hidden = false;
}

async function helperAction(operation: 'hello' | 'openSettings') {
  helperStatus.textContent = '正在连接 Mac 本机助手…';
  credentialStatus.hidden = true;
  const reply: NativeReply = await browser.runtime.sendMessage({ type: 'native:request', operation })
    .catch(() => ({ ok: false, code: 'HELPER_UNAVAILABLE' }));
  if (reply?.ok) {
    helperStatus.textContent = operation === 'hello'
      ? `已连接 Mac 本机助手 ${reply.helperVersion ?? ''}。` : '打开助手的请求已发送。';
    if (operation === 'hello') void refreshCredentialStatus();
  } else {
    helperStatus.textContent = reply?.code === 'HELPER_VERSION_MISMATCH' ? '助手与扩展版本不匹配，请更新助手。'
      : reply?.code === 'HELPER_UNAVAILABLE' ? '找不到本机助手，请先安装。'
        : '助手连接中断，请重试。';
  }
}

document.querySelector('#open-helper')!.addEventListener('click', () => { void helperAction('openSettings'); });
document.querySelector('#check-helper')!.addEventListener('click', () => { void helperAction('hello'); });

for (const [code, label] of Object.entries(languageNames)) {
  source.add(new Option(label, code));
  target.add(new Option(label, code));
}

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

let pair: LanguagePair | undefined;
let revision = 0;
let available = false;

async function refreshAvailability() {
  const current = ++revision;
  pair = undefined;
  submit.disabled = true;
  const value = text.value.trim();
  if (!value) {
    status.textContent = '请输入要翻译的文字。';
    return;
  }
  status.textContent = '正在检查语言包…';
  try {
    const sourceLanguage = source.value === 'auto' ? await detectSource(value) : source.value;
    if (current !== revision) return;
    if (!sourceLanguage) {
      status.textContent = '无法确定原文语言，请手动选择。';
      return;
    }
    const detected = { sourceLanguage, targetLanguage: target.value };
    const state = await localAvailability(detected);
    if (current !== revision) return;
    available = state === 'available';
    if (state === 'unavailable') {
      status.textContent = 'Chrome 本机翻译目前不支持这组语言，或浏览器未提供此功能。';
      return;
    }
    pair = detected;
    submit.disabled = false;
    submit.textContent = available ? '本机试译' : '下载语言包并试译';
    status.textContent = available ? '本机翻译已就绪。' : '准备语言包后即可试译。';
  } catch {
    if (current === revision) status.textContent = '检查失败，请重新选择语言。';
  }
}

form.addEventListener('input', () => {
  result.textContent = '';
  void refreshAvailability();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pair || fields.disabled) return;
  fields.disabled = true;
  progress.hidden = available;
  progress.value = 0;
  result.textContent = '';
  status.textContent = available ? '正在本机翻译…' : '正在准备语言包…';
  try {
    const [translation] = await translateLocally(pair, [text.value.trim()], {
      prepare: true,
      progress: (fraction) => { progress.value = fraction; },
    });
    result.lang = pair.targetLanguage;
    result.textContent = translation ?? '';
    status.textContent = '本机翻译完成。';
    available = true;
    submit.textContent = '本机试译';
  } catch (error) {
    status.textContent = error instanceof LocalTranslationError && error.code === 'UNSUPPORTED_LANGUAGE'
      ? 'Chrome 本机翻译目前不支持这组语言。'
      : '准备或试译失败，请检查语言包下载条件后重试。';
  } finally {
    progress.hidden = true;
    fields.disabled = false;
  }
});

async function initialize() {
  const token = location.hash.slice(1);
  if (token.startsWith('site=')) renderSiteAuthorization(token);
  if (/^[a-f0-9-]{36}$/.test(token)) {
    history.replaceState(null, '', location.pathname);
    const key = transferPrefix + token;
    const saved = (await browser.storage.session.get(key))[key];
    await browser.storage.session.remove(key);
    if (isSelectionTransfer(saved)) {
      const notice = document.querySelector<HTMLParagraphElement>('#selection-notice')!;
      notice.hidden = false;
      notice.textContent = saved.reason === 'restricted'
        ? '当前页面限制扩展插入卡片，已将选区带到这里。'
        : '已将刚才选中的文本带到这里。';
      text.value = saved.text;
      if (saved.sourceLanguage) {
        if (![...source.options].some((option) => option.value === saved.sourceLanguage)) {
          source.add(new Option(saved.sourceLanguage, saved.sourceLanguage));
        }
        source.value = saved.sourceLanguage;
      }
      if (saved.targetLanguage && [...target.options].some((option) => option.value === saved.targetLanguage)) {
        target.value = saved.targetLanguage;
      }
    }
  }
}

function renderSiteAuthorization(hash: string) {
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

void initialize().catch(() => {}).finally(refreshAvailability);
