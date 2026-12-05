const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,dd,dt,figcaption,th,td';
const skipped = 'nav,aside,footer,script,style,template,pre,code,kbd,samp,form,input,textarea,select,button,svg,math,[hidden],[inert],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[data-huayue-translation],#huayue-selection';

export type PageBlock = {
  element: HTMLElement;
  text: string;
  singleText?: Text;
  original?: string;
  applied?: string;
  translation?: string;
  line?: HTMLElement;
};

function available(element: HTMLElement) {
  if (!element.getClientRects().length || element.closest(skipped)) return false;
  const style = getComputedStyle(element);
  return style.visibility === 'visible' && style.display !== 'none';
}

export function readBlock(element: HTMLElement): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest(skipped) || parent?.closest(blockSelector) !== element) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let content = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) content += node.textContent;
  return content.replace(/\s+/g, ' ').trim();
}

export function findBlocks(): PageBlock[] {
  if (!document.body) return [];
  return [...document.body.querySelectorAll<HTMLElement>(blockSelector)].flatMap((element) => {
    if (!available(element)) return [];
    const text = readBlock(element);
    if (!text || text.length > 4_000 || !/\p{L}/u.test(text)) return [];
    const first = element.firstChild;
    const singleText = element.childNodes.length === 1 && first instanceof Text ? first : undefined;
    return [{ element, text, singleText, original: singleText?.data }];
  });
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
