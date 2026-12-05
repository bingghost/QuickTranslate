const skipped = 'nav,aside,footer,script,style,noscript,template,iframe,canvas,video,audio,object,pre,code,kbd,samp,form,input,textarea,select,button,[role="button"],svg,math,[hidden],[inert],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[data-huayue-translation],#huayue-selection';

export const paragraphBreak = '\n\n';

export type PageBlock = {
  element: HTMLElement;
  text: string;
  // Paragraphs of the block, each cut into pieces short enough to send. `parts` is the pieces
  // to translate. A piece without words, such as a bare link, is shown as it is.
  paragraphs: string[][];
  parts: string[];
  singleText?: Text;
  original?: string;
  applied?: string;
  translation?: string;
  line?: HTMLElement;
};

// Inline boxes continue the sentence around them. Anything else starts a block of its own.
function inline(style: CSSStyleDeclaration) {
  return style.display.startsWith('inline') || style.display === 'contents';
}

// The element whose box holds this text: its nearest ancestor that is not inline.
// Sites built from div and span have no p or li to go by, so the layout decides.
function owner(text: Text, known: Map<Element, HTMLElement>) {
  const path: Element[] = [];
  let element = text.parentElement;
  while (element && element !== document.body && !known.has(element) && inline(getComputedStyle(element))) {
    path.push(element);
    element = element.parentElement;
  }
  const found = element && (known.get(element) ?? element);
  if (found instanceof HTMLElement) for (const passed of path) known.set(passed, found);
  return found instanceof HTMLElement ? found : undefined;
}

const prose = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,dd,dt,figcaption,th,td';

// Outside prose tags a block needs to read like a sentence. Counters, dates, handles,
// tags, tickers and bare links are interface labels that a translation only clutters.
function words(text: string) {
  return text.split(/\s+/).filter((word) => /\p{L}/u.test(word) && !/^[#@$]|^\S+\.\S+\/|:\/\//.test(word));
}

function worthTranslating(element: HTMLElement, text: string) {
  const count = words(text).length;
  if (!count) return false;
  return element.matches(prose) || count >= 3 || /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]{6}/u.test(text);
}

function available(element: HTMLElement) {
  if (element.closest(skipped)) return false;
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  // Headings kept for screen readers alone are clipped to a single pixel.
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1;
}

export function readBlock(element: HTMLElement, previous?: PageBlock): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Element) {
        if (node.matches(skipped)) return NodeFilter.FILTER_REJECT;
        const style = getComputedStyle(node);
        if (!inline(style) || style.opacity === '0' || style.contentVisibility === 'hidden') {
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
      content += '\n';
      continue;
    }
    const applied = previous?.applied;
    const raw = (node === previous?.singleText && applied !== undefined && node.textContent === applied
      ? previous.original : node.textContent) ?? '';
    // A newline in the source is a line break on screen only where white-space preserves it.
    const preserved = /^(pre|break-spaces)/.test(getComputedStyle(node.parentElement!).whiteSpace);
    content += preserved ? raw : raw.replace(/\n/g, ' ');
  }
  // A blank line separates paragraphs and is kept. A single line break becomes a space.
  return content.split(/\n[^\S\n]*\n\s*/).map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(Boolean).join(paragraphBreak);
}

export function findBlocks(previous = new Map<HTMLElement, PageBlock>()): PageBlock[] {
  if (!document.body) return [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => node instanceof Element
      ? (node.matches(skipped) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
      : /\S/.test((node as Text).data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  const known = new Map<Element, HTMLElement>();
  const elements = new Set<HTMLElement>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = owner(node as Text, known);
    if (element) elements.add(element);
  }
  return [...elements].flatMap((element) => {
    if (!available(element)) return [];
    const old = previous.get(element);
    const text = readBlock(element, old);
    if (!worthTranslating(element, text)) return [];
    const first = element.firstChild;
    const singleText = first instanceof Text && [...element.childNodes].every((node) =>
      node === first || (node instanceof HTMLElement && node.hasAttribute('data-huayue-translation'))) ? first : undefined;
    if (old?.text === text && old.singleText === singleText
      && (!singleText || singleText.data === (old.applied ?? old.original))) return [old];
    const paragraphs = text.split(paragraphBreak).map(splitText);
    const parts = paragraphs.flat().filter((piece) => words(piece).length);
    return [{ element, text, paragraphs, parts, singleText, original: singleText?.data }];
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

function spills(line: HTMLElement) {
  const bottom = line.getBoundingClientRect().bottom;
  let ancestor = line.parentElement;
  for (let depth = 0; ancestor && ancestor !== document.body && depth < 6; depth += 1, ancestor = ancestor.parentElement) {
    if (ancestor.getBoundingClientRect().bottom + 1 < bottom) return true;
  }
  return false;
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
  const short = block.text.length <= 40;
  const top = short ? block.element.getBoundingClientRect().top : 0;
  block.element.append(line);
  block.line = line;
  // A short label in a box of fixed height (a sticky title bar) has no room for a second
  // line: it spills over what follows, or pushes the label up when the box centres it.
  // Put the translation beside the original.
  if (short && (spills(line) || Math.abs(block.element.getBoundingClientRect().top - top) > 0.5)) {
    line.style.cssText = 'margin-inline-start:0.5em;';
  }
}
