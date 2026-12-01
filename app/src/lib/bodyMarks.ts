// The search's words marked in the open message's text while searching (Lars's #54): in the
// reader and in a conversation's cards, gone again when the search is cleared.

import { createEffect, createRoot, createSignal } from 'solid-js';
import { highlightRegex } from './query';
import { searchActive, searchFields, searchQuery } from '../state';

/** What to mark: the search's words looked for in the text (`body:` ones, and plain ones while
 *  Match in has Text), a moment after typing stops; null while there's no search. */
const [bodyRegex, setBodyRegex] = createSignal<RegExp | null>(null);
{
  let t: ReturnType<typeof setTimeout> | undefined;
  createRoot(() =>
    createEffect(() => {
      const re = searchActive() ? highlightRegex(searchQuery(), 'body', searchFields().includes('body')) : null;
      clearTimeout(t);
      t = setTimeout(() => {
        if (re?.source !== bodyRegex()?.source) setBodyRegex(re);
      }, 300);
    }),
  );
}

const MARK = 'search-hit';
/** Text in these isn't the message's to mark. */
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'TITLE']);

/** Take out the marks put in before. */
export function unmarkWords(doc: Document): void {
  const marks = doc.querySelectorAll(`mark.${MARK}`);
  const parents = new Set<Node>();
  for (const m of marks) {
    const p = m.parentNode;
    if (!p) continue;
    p.replaceChild(doc.createTextNode(m.textContent ?? ''), m);
    parents.add(p);
  }
  for (const p of parents) p.normalize();
}

/** Mark every match of `re` (from `highlightRegex`: group 1 the boundary, group 2 the word) in
 *  the document's text. Returns how many. */
export function markWords(doc: Document, re: RegExp): number {
  const root = doc.body;
  if (!root) return 0;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const el = n.parentElement;
      if (!el || SKIP.has(el.tagName) || el.closest(`mark.${MARK}`)) return NodeFilter.FILTER_REJECT;
      return n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  let count = 0;
  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    re.lastIndex = 0;
    const hits = [...text.matchAll(re)]
      .map((m) => ({ start: (m.index ?? 0) + (m[1]?.length ?? 0), len: m[2]?.length ?? 0 }))
      .filter((h) => h.len > 0);
    if (!hits.length) continue;
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const h of hits) {
      if (h.start > last) frag.append(text.slice(last, h.start));
      const mark = doc.createElement('mark');
      mark.className = MARK;
      // As in the list's rows (set here: the message's own styles are its own).
      mark.style.cssText = 'background: rgba(255, 204, 0, 0.42); color: inherit; border-radius: 2px;';
      mark.textContent = text.slice(h.start, h.start + h.len);
      frag.append(mark);
      last = h.start + h.len;
      count++;
    }
    if (last < text.length) frag.append(text.slice(last));
    node.parentNode?.replaceChild(frag, node);
  }
  return count;
}

/** Keep a message frame's marks in step with the search, until `dispose`. */
export function watchBodyMarks(frame: HTMLIFrameElement): () => void {
  return createRoot((dispose) => {
    createEffect(() => {
      const re = bodyRegex();
      const doc = frame.contentDocument;
      if (!doc) return;
      unmarkWords(doc);
      if (re) markWords(doc, re);
    });
    return dispose;
  });
}

/** Ranges of every match of `re` in the element's text (for the Highlight API). */
function matchRanges(root: Element, re: RegExp): Range[] {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Range[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue ?? '';
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const start = (m.index ?? 0) + (m[1]?.length ?? 0);
      const len = m[2]?.length ?? 0;
      if (!len) continue;
      const r = doc.createRange();
      r.setStart(n, start);
      r.setEnd(n, start + len);
      out.push(r);
    }
  }
  return out;
}

/** A plain-text body, drawn by the app itself (its nodes aren't ours to change): the matches
 *  are painted as a CSS highlight (`::highlight(search-hit)` in styles.css) instead of marked.
 *  Where the Highlight API is missing, nothing is. Until `dispose`. */
export function watchPlainMarks(el: HTMLElement): () => void {
  const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined;
  if (!registry || typeof Highlight === 'undefined') return () => {};
  let all = registry.get(MARK);
  if (!all) {
    all = new Highlight();
    registry.set(MARK, all);
  }
  const hl = all;
  let mine: Range[] = [];
  const clear = () => {
    for (const r of mine) hl.delete(r);
    mine = [];
  };
  return createRoot((dispose) => {
    let re: RegExp | null = null;
    const paint = () => {
      clear();
      if (!re) return;
      mine = matchRanges(el, re);
      for (const r of mine) hl.add(r);
    };
    // Quoted text shown or the body drawn again: paint anew.
    const mo = new MutationObserver(paint);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    createEffect(() => {
      re = bodyRegex();
      paint();
    });
    return () => {
      mo.disconnect();
      clear();
      dispose();
    };
  });
}
