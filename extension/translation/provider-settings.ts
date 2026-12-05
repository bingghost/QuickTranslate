import { browser } from 'wxt/browser';
import type { NativePayload, NativeProvider } from './native-helper';

export const activeOfficialProviders: readonly NativeProvider[] = ['deepl', 'openai', 'claude'];
const prefix = 'official-provider:';

export function liveOfficialProvider(value: unknown): value is NativeProvider {
  return activeOfficialProviders.some((provider) => provider === value);
}

export async function providerConfig(provider: NativeProvider) {
  const key = prefix + provider;
  const value = (await browser.storage.local.get(key))[key];
  const stored = (value && typeof value === 'object' ? value : {}) as {
    consent?: unknown; deepLPlan?: unknown; model?: unknown;
  };
  return {
    consent: stored.consent === true,
    deepLPlan: stored.deepLPlan === 'free' || stored.deepLPlan === 'standard' ? stored.deepLPlan : 'auto',
    model: typeof stored.model === 'string' ? stored.model : '',
  };
}

export async function saveProviderConfig(provider: NativeProvider, config: {
  consent: boolean; deepLPlan?: string; model?: string;
}) {
  await browser.storage.local.set({ [prefix + provider]: config });
}

export async function allowedProvider(provider: NativeProvider): Promise<NativePayload | undefined> {
  const config = await providerConfig(provider);
  if (!config.consent) return undefined;
  return { provider, deepLPlan: config.deepLPlan, model: config.model };
}

export function providerError(code: unknown) {
  switch (code) {
    case 'PROVIDER_CONSENT_REQUIRED': return '请在设置页确认将文本发送给此翻译服务。';
    case 'KEY_MISSING': return '请先在 Mac 本机助手中配置该服务的密钥。';
    case 'KEYCHAIN_LOCKED': return 'macOS 钥匙串已锁定，请解锁后重试。';
    case 'KEYCHAIN_DENIED': return 'macOS 钥匙串拒绝访问，请检查助手的访问权限。';
    case 'HELPER_UNAVAILABLE': return '找不到本机助手，请先安装。';
    case 'HELPER_VERSION_MISMATCH': return '请将 Mac 本机助手更新到配套版本。';
    case 'AUTH_FAILED': return '服务未接受密钥，请检查密钥与套餐。';
    case 'QUOTA_EXCEEDED': return '服务额度已用完，请检查账户。';
    case 'RATE_LIMITED': return '服务限制请求频率，请稍后重试。';
    case 'INVALID_MODEL': return '服务不支持该模型，请检查模型 ID。';
    case 'INVALID_RESPONSE': return '服务返回的译文不完整或格式有误。';
    case 'TRUNCATED_RESPONSE': return '服务的输出已截断，可以缩短待译文本后再试。';
    case 'INPUT_TOO_LARGE': return '文本超过当前服务的单次上限。';
    case 'MEMORY_SHORT_ONLY': return 'MyMemory 只用于短句翻译。';
    case 'NETWORK': return '无法连接所选服务，请检查网络。';
    case 'UNSUPPORTED_LANGUAGE': return '所选服务不支持这组语言。';
    case 'TIMEOUT':
    case 'HELPER_TIMEOUT': return '等待响应超时，请检查网络或服务状态。';
    default: return '翻译服务暂时无法返回译文，请重试。';
  }
}
