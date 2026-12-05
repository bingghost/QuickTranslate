import { browser } from 'wxt/browser';
import { chromeLanguage, detectSource } from '../translation/local';
import { displayBlock, findBlocks, restoreBlock, type PageBlock } from '../translation/page-content';
import { originalState, type PageCommand, type PageState } from '../translation/page-state';

const runtime = globalThis as typeof globalThis & { huayuePageInstalled?: boolean };
const targetLanguage = 'zh';

export default defineUnlistedScript(() => {
  if (runtime.huayuePageInstalled) return;
  runtime.huayuePageInstalled = true;
  let state: PageState = { ...originalState };
  let blocks: PageBlock[] = [];
  let revision = 0;

  function update(change: Partial<PageState>) {
    state = { ...state, ...change };
    void browser.runtime.sendMessage({ type: 'page:progress', state }).catch(() => {});
  }

  function restore() {
    revision += 1;
    blocks.forEach(restoreBlock);
    blocks = [];
    state = { ...originalState };
    update({});
  }

  async function start() {
    restore();
    const current = revision;
    blocks = findBlocks();
    if (!blocks.length) {
      update({ phase: 'failed', error: '没有找到可翻译的正文。' });
      return;
    }
    update({ phase: 'running', total: blocks.length });
    try {
      const sample = blocks.map(({ text }) => text).join(' ').slice(0, 2_000);
      const sourceLanguage = await detectSource(sample) ?? chromeLanguage(document.documentElement.lang);
      if (current !== revision) return;
      if (!sourceLanguage) {
        update({ phase: 'failed', error: '没有识别出网页语言，可先选择一段文字试译。' });
        return;
      }
      for (let index = 0; index < blocks.length; index += 8) {
        const batch = blocks.slice(index, index + 8);
        const response = await browser.runtime.sendMessage({
          type: 'local:translate', pair: { sourceLanguage, targetLanguage }, texts: batch.map(({ text }) => text),
        });
        if (current !== revision) return;
        if (!response?.ok || response.translations?.length !== batch.length) {
          update({
            phase: 'failed',
            error: response?.code === 'MODEL_NOT_READY'
              ? '请先在设置页准备语言包。' : '本页翻译失败，原文和已有译文均可查看。',
          });
          return;
        }
        for (const [offset, block] of batch.entries()) {
          block.translation = response.translations[offset];
          displayBlock(block, state.mode, targetLanguage);
        }
        update({ completed: state.completed + batch.length });
      }
      update({ phase: 'done' });
    } catch {
      if (current === revision) update({ phase: 'failed', error: '本页翻译失败，请重试。' });
    }
  }

  browser.runtime.onMessage.addListener((message: PageCommand, sender, reply) => {
    if (sender.id !== browser.runtime.id) return;
    switch (message?.type) {
      case 'page:start':
        void start();
        break;
      case 'page:mode':
        if (message.mode === 'bilingual' || message.mode === 'translation') {
          update({ mode: message.mode });
          blocks.forEach((block) => displayBlock(block, state.mode, targetLanguage));
        }
        break;
      case 'page:restore':
        restore();
        break;
      case 'page:status':
        break;
      default:
        return;
    }
    reply(state);
  });
});
