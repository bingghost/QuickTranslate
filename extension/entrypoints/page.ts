import { browser } from 'wxt/browser';
import { chromeLanguage, detectSource } from '../translation/language';
import { displayBlock, findBlocks, paragraphBreak, restoreBlock, showsTranslation, type PageBlock } from '../translation/page-content';
import { originalState, samePageUrl, type PageCommand, type PageMode, type PageState } from '../translation/page-state';
import { defaultPreferences, engineNotice, getPageMode, type Engine } from '../translation/settings';
import { liveOfficialProvider, providerError } from '../translation/provider-settings';
import { translationRequestId } from '../translation/request-id';
import { extensionAlive } from '../translation/extension-context';

const runtime = globalThis as typeof globalThis & { huayuePageInstalled?: boolean };
const batchSize = 8;
const parallelBatches = 2;
const preloadPixels = 320;
const route = () => location.pathname + location.search;

export default defineUnlistedScript(() => {
  if (runtime.huayuePageInstalled) return;
  runtime.huayuePageInstalled = true;
  let job: PageJob | undefined;

  function progress(state: PageState) {
    if (!extensionAlive()) {
      retire();
      return;
    }
    void browser.runtime.sendMessage({ type: 'page:progress', state }).catch(() => {});
  }

  function restore() {
    job?.dispose();
    job = undefined;
    progress(originalState);
  }

  // Puts the page back and stops for good: a reloaded extension injects a fresh script.
  function retire() {
    const stale = job;
    job = undefined;
    stale?.dispose();
    window.removeEventListener('pagehide', restore);
    runtime.huayuePageInstalled = false;
  }

  window.addEventListener('pagehide', restore);
  browser.runtime.onMessage.addListener((message: PageCommand, sender, reply) => {
    if (sender.id !== browser.runtime.id) return;
    if (job && job.initialRoute !== route()) restore();
    switch (message?.type) {
      case 'page:start':
        if (message.expectedUrl && !samePageUrl(location.href, message.expectedUrl)) break;
        restore();
        job = new PageJob(progress, restore);
        void job.start();
        break;
      case 'page:mode':
        job?.setMode(message.mode);
        break;
      case 'page:pause':
        job?.pause();
        break;
      case 'page:resume':
        job?.resume();
        break;
      case 'page:retry':
        job?.retry();
        break;
      case 'page:restore':
        restore();
        break;
      case 'page:status':
        break;
      default:
        return;
    }
    reply(job?.state ?? originalState);
  });
});

class PageJob {
  readonly initialRoute = route();
  state: PageState = { ...originalState };
  private blocks = new Map<HTMLElement, PageBlock>();
  private cache = new Map<string, string>();
  private failures = new Set<string>();
  private inFlight = new Map<string, string[]>();
  private intersection = new IntersectionObserver(() => this.pump(), { rootMargin: `${preloadPixels}px 0px` });
  private mutations = new MutationObserver(() => this.deferScan());
  private scheduledScan?: number;
  private sourceLanguage?: string;
  private targetLanguage = defaultPreferences.targetLanguage;
  private engine: Engine = defaultPreferences.engine;
  private disposed = false;
  private paused = false;
  private startupError?: string;
  private error?: string;
  private requiresRetry = false;

  constructor(
    private readonly onState: (state: PageState) => void,
    private readonly onNavigation: () => void,
  ) {}

  async start() {
    this.startupError = undefined;
    this.mutations.observe(document.documentElement, {
      childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'contenteditable'],
    });
    window.addEventListener('popstate', this.checkRoute);
    window.navigation?.addEventListener('currententrychange', this.checkRoute);
    window.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    this.scan();
    try {
      const preferences = await browser.runtime.sendMessage({ type: 'translation:preferences' }) ?? defaultPreferences;
      const mode = await getPageMode(location.href);
      if (!this.current()) return;
      this.state = { ...this.state, mode };
      this.targetLanguage = preferences.targetLanguage;
      this.engine = preferences.engine;
      const notice = liveOfficialProvider(this.engine) ? undefined : engineNotice(this.engine, true);
      if (notice) {
        this.startupError = notice;
        this.report();
        return;
      }
      const sample = [...this.blocks.values()].map(({ text }) => text).join(' ').slice(0, 2_000);
      const language = await detectSource(sample) ?? chromeLanguage(document.documentElement.lang);
      if (!this.current()) return;
      if (!language) {
        this.startupError = '没有识别出网页语言，可先选择一段文字试译。';
        this.report();
        return;
      }
      this.sourceLanguage = language;
      this.pump();
    } catch {
      if (this.current()) {
        this.startupError = '无法识别网页语言。';
        this.report();
      }
    }
  }

  setMode(mode: PageMode) {
    if (!['bilingual', 'translation'].includes(mode) || mode === this.state.mode) return;
    this.state = { ...this.state, mode };
    for (const block of this.blocks.values()) displayBlock(block, mode, this.targetLanguage);
    this.onState(this.state);
  }

  pause() {
    this.paused = true;
    this.report();
  }

  resume() {
    this.paused = false;
    this.pump();
  }

  retry() {
    this.failures.clear();
    this.requiresRetry = false;
    this.error = undefined;
    if (this.sourceLanguage) this.pump();
    else void this.start();
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.scheduledScan);
    this.mutations.disconnect();
    this.intersection.disconnect();
    window.removeEventListener('popstate', this.checkRoute);
    window.navigation?.removeEventListener('currententrychange', this.checkRoute);
    window.removeEventListener('scroll', this.onScroll, true);
    for (const requestId of extensionAlive() ? this.inFlight.keys() : []) {
      void browser.runtime.sendMessage({ type: 'local:cancel', requestId }).catch(() => {});
    }
    this.inFlight.clear();
    for (const block of this.blocks.values()) restoreBlock(block);
    this.blocks.clear();
  }

  private checkRoute = () => { this.current(); };
  private onScroll = () => this.deferScan();

  private current() {
    if (this.disposed) return false;
    if (route() === this.initialRoute) return true;
    this.onNavigation();
    return false;
  }

  private deferScan() {
    if (this.scheduledScan !== undefined) return;
    this.scheduledScan = window.setTimeout(() => {
      this.scheduledScan = undefined;
      this.scan();
    }, 60);
  }

  private scan() {
    if (!this.current()) return;
    const updated = new Map(findBlocks(this.blocks).map((block) => [block.element, block]));
    for (const [element, block] of this.blocks) {
      if (block === updated.get(element)) continue;
      restoreBlock(block);
      this.intersection.unobserve(element);
    }
    for (const [element, block] of updated) {
      if (block !== this.blocks.get(element)) this.intersection.observe(element);
    }
    this.blocks = updated;
    this.pump();
  }

  private pump() {
    if (!this.current()) return;
    if (this.sourceLanguage && !this.paused && !this.requiresRetry) {
      const parts = this.pendingInViewport();
      while (this.inFlight.size < parallelBatches && parts.length) {
        void this.translateBatch(this.sourceLanguage, parts.splice(0, batchSize));
      }
    }
    this.report();
  }

  private pendingInViewport() {
    const busy = new Set([...this.inFlight.values()].flat());
    const near = [...this.blocks.values()].map((block) => {
      const box = block.element.getBoundingClientRect();
      const distance = Math.max(0, -box.bottom, box.top - innerHeight);
      return { block, distance };
    }).filter(({ distance }) => distance <= preloadPixels).sort((a, b) => a.distance - b.distance);
    return [...new Set(near.flatMap(({ block }) => block.parts)
      .filter((part) => !busy.has(part) && !this.cache.has(part) && !this.failures.has(part)))];
  }

  private async translateBatch(sourceLanguage: string, texts: string[]) {
    const requestId = translationRequestId();
    this.inFlight.set(requestId, texts);
    try {
      const response = await browser.runtime.sendMessage({
        type: 'translation:run', requestId, engine: this.engine, wholePage: true,
        pair: { sourceLanguage, targetLanguage: this.targetLanguage }, texts,
      });
      if (!this.current()) return;
      if (!response?.ok || !Array.isArray(response.translations) || response.translations.length !== texts.length) {
        this.requiresRetry ||= [
          'MODEL_NOT_READY', 'PROVIDER_CONSENT_REQUIRED', 'KEY_MISSING', 'KEYCHAIN_LOCKED', 'KEYCHAIN_DENIED',
          'HELPER_UNAVAILABLE', 'HELPER_VERSION_MISMATCH', 'AUTH_FAILED', 'QUOTA_EXCEEDED', 'RATE_LIMITED', 'NETWORK',
        ].includes(response?.code);
        this.fail(texts, response?.code === 'MODEL_NOT_READY' ? '请先在设置页准备语言包，再重试。'
          : liveOfficialProvider(this.engine) ? providerError(response?.code) : undefined);
        return;
      }
      for (const [index, input] of texts.entries()) {
        const translation = response.translations[index];
        if (typeof translation === 'string' && translation.trim()) this.cache.set(input, translation);
        else this.fail([input]);
      }
    } catch {
      if (this.current()) this.fail(texts);
    } finally {
      this.inFlight.delete(requestId);
      this.pump();
    }
  }

  private fail(texts: string[], notice = '有段落翻译失败，可重试失败段。') {
    this.error = notice;
    texts.forEach((text) => this.failures.add(text));
  }

  private report() {
    let completed = 0;
    let failed = false;
    for (const block of this.blocks.values()) {
      if (block.parts.every((part) => this.cache.has(part))) {
        completed += 1;
        const joint = /^zh|^ja/.test(this.targetLanguage) ? '' : ' ';
        const translation = block.paragraphs.map((pieces) => pieces.map((piece) => this.cache.get(piece) ?? piece).join(joint))
          .join(paragraphBreak);
        if (translation !== block.translation || (translation !== block.text && !showsTranslation(block) && !block.line?.isConnected)) {
          block.translation = translation;
          displayBlock(block, this.state.mode, this.targetLanguage);
        }
      }
      if (block.parts.some((part) => this.failures.has(part))) failed = true;
    }
    const total = this.blocks.size;
    const waitingForRetry = failed && !this.inFlight.size;
    this.state = {
      ...this.state,
      phase: this.paused ? 'paused' : this.startupError || total === 0 ? 'failed'
        : completed === total ? 'done' : waitingForRetry ? 'failed' : 'running',
      completed, total,
      error: this.startupError ?? (total === 0 ? '没有找到可翻译的正文。' : failed ? this.error : undefined),
    };
    this.onState(this.state);
  }
}
