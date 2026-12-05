import { browser } from 'wxt/browser';
import type { NativeReply } from '../../translation/native-helper';
import { liveOfficialProvider, providerConfig, providerError, saveProviderConfig } from '../../translation/provider-settings';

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
