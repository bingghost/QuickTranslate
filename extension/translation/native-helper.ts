import { browser } from 'wxt/browser';

const hostName = 'com.huayue.translate';
const version = 1;

export type NativeReply = {
  version?: number;
  requestId?: string;
  ok: boolean;
  code?: string;
  helperVersion?: string;
  operations?: string[];
  configured?: boolean;
  translations?: string[];
};

export type NativeOperation = 'hello' | 'openSettings' | 'credentialStatus' | 'translate' | 'testProvider';
export type NativeProvider = 'deepl' | 'openai' | 'claude';

export type NativePayload = {
  provider?: NativeProvider;
  deepLPlan?: string;
  model?: string;
  texts?: string[];
  sourceLanguage?: string;
  targetLanguage?: string;
};

export async function nativeRequest(operation: NativeOperation, payload: NativePayload = {}, signal?: AbortSignal): Promise<NativeReply> {
  if (signal?.aborted) return { ok: false, code: 'CANCELLED' };
  let port: ReturnType<typeof browser.runtime.connectNative>;
  try {
    port = browser.runtime.connectNative(hostName);
  } catch {
    return { ok: false, code: 'HELPER_UNAVAILABLE' };
  }
  return new Promise((resolve) => {
    let current = '';
    let handshake = true;
    let settled = false;
    const deadline = setTimeout(() => finish({ ok: false, code: 'HELPER_TIMEOUT' }),
      operation === 'translate' || operation === 'testProvider' ? 30_000 : 5_000);
    const cancel = () => finish({ ok: false, code: 'CANCELLED' });

    function finish(reply: NativeReply) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      signal?.removeEventListener('abort', cancel);
      try { port.disconnect(); } catch { /* Port already disconnected. */ }
      resolve(reply);
    }

    function send(next: string) {
      current = crypto.randomUUID();
      try {
        port.postMessage({ version, requestId: current, operation: next, ...(next !== 'hello' && payload) });
      } catch {
        finish({ ok: false, code: 'HELPER_DISCONNECTED' });
      }
    }

    port.onMessage.addListener((reply: NativeReply) => {
      if (!reply || reply.requestId !== current) return;
      if (reply.version !== version) {
        finish({ ok: false, code: 'HELPER_VERSION_MISMATCH' });
      } else if (handshake && reply.ok && operation !== 'hello') {
        handshake = false;
        send(operation);
      } else {
        finish(reply);
      }
    });
    port.onDisconnect.addListener(() => {
      const detail = (browser.runtime.lastError?.message ?? '').toLowerCase();
      const missing = detail.includes('not found') || detail.includes('not registered') || detail.includes('forbidden');
      finish({ ok: false, code: missing ? 'HELPER_UNAVAILABLE' : 'HELPER_DISCONNECTED' });
    });
    signal?.addEventListener('abort', cancel, { once: true });
    send('hello');
  });
}
