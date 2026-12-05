import { browser } from 'wxt/browser';
import type { NativeProvider, NativeReply } from '../../translation/native-helper';

const helperStatus = document.querySelector('#helper-status')!;
const badges = document.querySelectorAll<HTMLElement>('form[data-provider] [data-credential]');

function clearCredentialStatus() {
  for (const badge of badges) badge.textContent = '';
}

async function refreshCredentialStatus() {
  await Promise.all([...badges].map(async (badge) => {
    const provider = badge.closest('form')!.dataset.provider as NativeProvider;
    const reply: NativeReply = await browser.runtime.sendMessage({ type: 'native:request', operation: 'credentialStatus', provider })
      .catch(() => ({ ok: false, code: 'HELPER_UNAVAILABLE' }));
    badge.dataset.state = reply?.ok && reply.configured ? 'ready' : 'missing';
    badge.textContent = reply?.ok ? (reply.configured ? '密钥已配置' : '密钥未配置')
      : reply?.code === 'KEYCHAIN_LOCKED' ? '钥匙串已锁定' : '无法读取钥匙串状态';
  }));
}

async function helperAction(operation: 'hello' | 'openSettings') {
  helperStatus.textContent = '正在连接 Mac 本机助手…';
  clearCredentialStatus();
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
