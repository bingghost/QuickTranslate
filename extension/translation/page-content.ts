const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,dd,dt,figcaption,th,td';
const skipped = 'nav,aside,footer,script,style,template,pre,code,kbd,samp,form,input,textarea,select,button,svg,math,[hidden],[inert],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[data-huayue-translation],#huayue-selection';

export type PageBlock = {
  element: HTMLElement;
  text: string;
  parts: string[];
  singleText?: Text;
  original?: string;
  applied?: string;
  translation?: string;
  line?: HTMLElement;
};

function available(element: HTMLElement) {
  if (element.closest(skipped)) return false;
  return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

export function readBlock(element: HTMLElement, previous?: PageBlock): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Element) {
        if (node.matches(skipped) || node.matches(blockSelector)) return NodeFilter.FILTER_REJECT;
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden') {
          return NodeFilter.FILTER_REJECT;
        }
        return node.tagName === 'BR' && style.visibility === 'visible' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
      return node.parentElement && getComputedStyle(node.parentElement).visibility === 'visible'
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let content = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      content += ' ';
      continue;
    }
    const applied = previous?.applied;
    content += node === previous?.singleText && applied !== undefined && node.textContent === applied
      ? previous.original : node.textContent;
  }
  return content.replace(/\s+/g, ' ').trim();
}

export function findBlocks(previous = new Map<HTMLElement, PageBlock>()): PageBlock[] {
  if (!document.body) return [];
  return [...document.body.querySelectorAll<HTMLElement>(blockSelector)].flatMap((element) => {
    if (!available(element)) return [];
    const old = previous.get(element);
    const text = readBlock(element, old);
    if (!text || !/\p{L}/u.test(text)) return [];
    const first = element.firstChild;
    const singleText = first instanceof Text && [...element.childNodes].every((node) =>
      node === first || (node instanceof HTMLElement && node.hasAttribute('data-huayue-translation'))) ? first : undefined;
    if (old?.text === text && old.singleText === singleText
      && (!singleText || singleText.data === (old.applied ?? old.original))) return [old];
    return [{ element, text, parts: splitText(text), singleText, original: singleText?.data }];
  });
}

function splitText(text: string): string[] {
  const chunks: string[] = [];
  const limit = 2_000;
  for (let remaining = text; remaining;) {
    let cut = Math.min(remaining.length, limit);
    if (cut < remaining.length) {
      const space = remaining.lastIndexOf(' ', cut);
      if (space >= limit / 2) cut = space;
      const next = remaining.charCodeAt(cut);
      if (next >= 0xdc00 && next <= 0xdfff) cut -= 1;
    }
    const chunk = remaining.slice(0, cut).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(cut).trimStart();
  }
  return chunks;
}

export function restoreBlock(block: PageBlock) {
  if (block.applied !== undefined && block.singleText?.parentElement === block.element && block.singleText.data === block.applied) {
    block.singleText.data = block.original ?? '';
  }
  block.applied = undefined;
  block.line?.remove();
  block.line = undefined;
}

export function displayBlock(block: PageBlock, mode: 'translation' | 'bilingual', lang: string) {
  restoreBlock(block);
  if (!block.translation || block.translation === block.text || !block.element.isConnected
    || readBlock(block.element) !== block.text) return;
  if (mode === 'translation' && block.singleText?.parentElement === block.element) {
    block.original = block.singleText.data;
    block.applied = block.translation;
    block.singleText.data = block.applied;
    return;
  }

  const line = document.createElement('span');
  line.setAttribute('data-huayue-translation', '');
  line.lang = lang;
  line.dir = 'auto';
  line.style.cssText = 'display:block;margin-block:0.3em;white-space:pre-wrap;overflow-wrap:anywhere;';
  line.textContent = block.translation;
  block.element.append(line);
  block.line = line;
}
