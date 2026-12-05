import { browser } from 'wxt/browser';
import type { NativeReply } from '../../translation/native-helper';
import { liveOfficialProvider, providerConfig, providerError, saveProviderConfig } from '../../translation/provider-settings';
import { memoryConsentKey, memoryOrigin } from '../../translation/mymemory';

for (const form of document.querySelectorAll<HTMLFormElement>('form[data-provider]')) {
  const candidate = form.dataset.provider;
  if (!liveOfficialProvider(candidate)) continue;
  const provider = candidate;
  const fields = form.querySelector('fieldset')!;
  const consent = form.querySelector<HTMLInputElement>('input[name="consent"]')!;
  const deepLPlan = form.querySelector<HTMLSelectElement>('select[name="deepLPlan"]');
  const model = form.querySelector<HTMLInputElement>('input[name="model"]');
  const feedback = form.querySelector<HTMLElement>('[role="status"]')!;
  const example = form.querySelector<HTMLElement>('[data-example]')!;
  const test = form.querySelector<HTMLButtonElement>('[data-test-provider]')!;

  void providerConfig(provider).then((stored) => {
    consent.checked = stored.consent;
    if (deepLPlan) deepLPlan.value = stored.deepLPlan;
    if (model) model.value = stored.model || model.defaultValue;
  }).catch(() => { feedback.textContent = '无法读取服务设置。'; })
    .finally(() => { fields.disabled = false; });

  function persist() {
    return saveProviderConfig(provider, {
      consent: consent.checked, deepLPlan: deepLPlan?.value, model: model?.value.trim(),
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await persist();
      feedback.textContent = '服务设置已保存。';
    } catch {
      feedback.textContent = '保存服务设置失败。';
    }
  });

  test.addEventListener('click', async () => {
    fields.disabled = true;
    example.textContent = '';
    feedback.textContent = '正在翻译固定样句…';
    try {
      await persist();
      const reply: NativeReply = await browser.runtime.sendMessage({
        type: 'native:request', operation: 'testProvider', provider,
      });
      if (!reply?.ok || !reply.translations?.[0]?.trim()) {
        feedback.textContent = providerError(reply?.code ?? 'INVALID_RESPONSE');
        return;
      }
      feedback.textContent = '连接测试通过。';
      example.textContent = reply.translations[0];
    } catch {
      feedback.textContent = '测试连接失败，请重试。';
    } finally {
      fields.disabled = false;
    }
  });
}

const memoryToggle = document.querySelector<HTMLButtonElement>('#memory-toggle')!;
const memoryTest = document.querySelector<HTMLButtonElement>('#memory-test')!;
const memoryStatus = document.querySelector('#memory-status')!;
const memoryResult = document.querySelector('#memory-result')!;
let memoryEnabled = false;

function renderMemory() {
  memoryToggle.textContent = memoryEnabled ? '停用 MyMemory' : '启用并允许发送短句';
  memoryToggle.disabled = false;
  memoryTest.disabled = !memoryEnabled;
}

void browser.storage.local.get(memoryConsentKey).then(async (stored) => {
  memoryEnabled = stored[memoryConsentKey] === true && await browser.permissions.contains({ origins: [memoryOrigin] });
}).catch(() => { memoryStatus.textContent = '无法读取服务设置。'; }).finally(renderMemory);

memoryToggle.addEventListener('click', async () => {
  memoryToggle.disabled = true;
  memoryTest.disabled = true;
  memoryResult.textContent = '';
  const permission = { origins: [memoryOrigin] };
  try {
    if (memoryEnabled) {
      await browser.storage.local.remove(memoryConsentKey);
      memoryEnabled = false;
      await browser.permissions.remove(permission).catch(() => false);
      memoryStatus.textContent = 'MyMemory 已停用。';
    } else if (await browser.permissions.request(permission)) {
      await browser.storage.local.set({ [memoryConsentKey]: true });
      memoryEnabled = true;
      memoryStatus.textContent = 'MyMemory 已启用。';
    } else {
      memoryStatus.textContent = '需要允许访问 MyMemory 才能启用。';
    }
  } catch {
    memoryStatus.textContent = '无法更新 MyMemory 设置。';
  } finally {
    renderMemory();
  }
});

memoryTest.addEventListener('click', async () => {
  memoryTest.disabled = true;
  memoryStatus.textContent = '正在翻译固定样句…';
  memoryResult.textContent = '';
  try {
    const reply = await browser.runtime.sendMessage({ type: 'mymemory:test' });
    if (reply?.ok && reply.translations?.[0]) {
      memoryResult.textContent = reply.translations[0];
      memoryStatus.textContent = '连接测试通过。';
    } else {
      memoryStatus.textContent = providerError(reply?.code);
    }
  } catch {
    memoryStatus.textContent = providerError('NETWORK');
  } finally {
    memoryTest.disabled = !memoryEnabled;
  }
});
