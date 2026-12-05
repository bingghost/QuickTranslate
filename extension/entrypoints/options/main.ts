import { browser } from 'wxt/browser';
import { detectSource, localAvailability, LocalTranslationError, translateLocally, type LanguagePair } from '../../translation/local';
import { isSelectionTransfer, transferPrefix } from '../../translation/selection-transfer';

const form = document.querySelector<HTMLFormElement>('#local-translation')!;
const fields = form.querySelector('fieldset')!;
const text = form.querySelector<HTMLTextAreaElement>('#source-text')!;
const source = form.querySelector<HTMLSelectElement>('#source-language')!;
const target = form.querySelector<HTMLSelectElement>('#target-language')!;
const submit = form.querySelector<HTMLButtonElement>('#local-submit')!;
const status = form.querySelector<HTMLParagraphElement>('#local-status')!;
const progress = form.querySelector<HTMLProgressElement>('#local-progress')!;
const result = form.querySelector<HTMLParagraphElement>('#local-result')!;

const languages = {
  zh: '简体中文', 'zh-Hant': '繁體中文', en: '英语', ja: '日语', ko: '韩语',
  fr: '法语', de: '德语', es: '西班牙语', it: '意大利语', pt: '葡萄牙语',
  ru: '俄语', ar: '阿拉伯语', hi: '印地语', th: '泰语', vi: '越南语',
};
for (const [code, label] of Object.entries(languages)) {
  source.add(new Option(label, code));
  target.add(new Option(label, code));
}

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

void initialize().catch(() => {}).finally(refreshAvailability);
