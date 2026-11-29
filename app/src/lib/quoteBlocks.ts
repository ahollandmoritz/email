// Answering inline: the original of a reply as blocks in the editor, to answer between.
//
// A message built with layout (a newsletter's tables, a receipt's columns) can't be edited
// without breaking it, so it isn't: it comes into the editor as a stack of blocks, each shown
// as the reader shows it, that can be answered between, removed, or split further, but not
// changed. Blocks are where the original's content stacks vertically: going down through
// wrappers with a single child (the outer table, a centering cell) to the first level with
// several parts (a table's rows, a div's paragraphs). Side-by-side columns are never split.
// Each block is wrapped in bare copies of its ancestors (their tables, cells and styles, without
// their other children), so it keeps its width, background and fonts; the original's <style>
// goes along once.

/** A reply's quote, split. */
export interface SplitQuote {
  /** "On …, Jane <jane@…> wrote:" (HTML), when the quote has one */
  attribution: string | null;
  /** the original's own CSS (its <style> elements), for every block */
  css: string;
  /** each block's HTML, in order */
  blocks: string[];
}

type Parse = (html: string) => Document;
const domParse: Parse = (html) => new DOMParser().parseFromString(html, 'text/html');

const SKIP = new Set(['STYLE', 'SCRIPT', 'META', 'TITLE', 'LINK', 'HEAD', 'TEMPLATE']);
const INLINE = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'BIG', 'BR', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'FONT', 'I', 'IMG', 'KBD',
  'LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR',
]);
/** Elements with a margin below them by default. */
const MARGINED = /^(P|UL|OL|DL|H[1-6]|BLOCKQUOTE|PRE|FIGURE|HR)$/;
const ELEMENT = 1;
const TEXT = 3;

const isElement = (n: Node): n is Element => n.nodeType === ELEMENT;
const isBr = (n: Node) => isElement(n) && n.tagName === 'BR';
const blank = (n: Node) => n.nodeType === TEXT && !(n.textContent ?? '').trim();

/** Not shown: a newsletter's hidden preheader and the like. */
function hidden(el: Element): boolean {
  const s = (el.getAttribute('style') ?? '').toLowerCase().replace(/\s+/g, '');
  return s.includes('display:none') || s.includes('mso-hide:all') || el.hasAttribute('hidden');
}

/** A table's rows, through its sections. */
function rows(table: Element): Element[] {
  const out: Element[] = [];
  for (const c of table.children) {
    if (c.tagName === 'TR') out.push(c);
    else if (/^(THEAD|TBODY|TFOOT)$/.test(c.tagName)) out.push(...[...c.children].filter((r) => r.tagName === 'TR'));
  }
  return out.filter((r) => !hidden(r));
}

/** `el`'s parts stacked vertically, each a run of nodes. A table's rows; a row's single cell
 *  (several side by side stay together); otherwise each block child, and the inline content
 *  between them, split at blank lines (two line breaks), or at each line break when `fine`. */
function parts(el: Element, fine: boolean): Node[][] {
  if (el.tagName === 'TABLE') return rows(el).map((r) => [r]);
  if (el.tagName === 'TR') {
    const cells = [...el.children].filter((c) => /^T[DH]$/.test(c.tagName) && !hidden(c));
    return cells.length ? [cells] : [];
  }
  const out: Node[][] = [];
  let run: Node[] = [];
  /** The run so far is a part: without line breaks at either end, except a blank line after
   *  it (`gap`), which stays with it: the space between two paragraphs. */
  const end = (gap: Node[] = []) => {
    while (run.length && (isBr(run[0]!) || blank(run[0]!))) run.shift();
    while (run.length && (isBr(run[run.length - 1]!) || blank(run[run.length - 1]!))) run.pop();
    if (run.length) out.push([...run, ...gap]);
    run = [];
  };
  const kids = [...el.childNodes];
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i]!;
    if (n.nodeType !== TEXT && !isElement(n)) continue;
    if (isElement(n) && (SKIP.has(n.tagName) || hidden(n))) continue;
    if (isElement(n) && !INLINE.has(n.tagName)) {
      end();
      out.push([n]);
      continue;
    }
    if (isBr(n)) {
      if (fine) {
        end();
        continue;
      }
      // A blank line (a break, perhaps whitespace, another break) ends a paragraph.
      let j = i + 1;
      while (j < kids.length && blank(kids[j]!)) j++;
      if (j < kids.length && isBr(kids[j]!)) {
        end(kids.slice(i, j + 1));
        i = j;
        continue;
      }
    }
    run.push(n);
  }
  end();
  return out;
}

/** Down through wrappers with a single part to the first level with several (or to the end). */
function level(root: Element, fine: boolean): { path: Element[]; el: Element; parts: Node[][] } {
  const path: Element[] = [];
  let el = root;
  for (;;) {
    const p = parts(el, fine);
    const only = p.length === 1 && p[0]!.length === 1 ? p[0]![0]! : null;
    if (only && isElement(only) && !INLINE.has(only.tagName)) {
      path.push(only);
      el = only;
      continue;
    }
    return { path, el, parts: p };
  }
}

/** Space a wrapper puts above (or below) its content belongs to the first (or last) block:
 *  its padding, margin, border and rounded corners there (inline, over its class's too). */
function trimEdges(el: Element, top: boolean, bottom: boolean): void {
  const style = (el as HTMLElement).style;
  if (!style || (top && bottom)) return;
  for (const [side, keep] of [['Top', top], ['Bottom', bottom]] as const) {
    if (keep) continue;
    style.setProperty(`padding-${side.toLowerCase()}`, '0', 'important');
    style.setProperty(`margin-${side.toLowerCase()}`, '0', 'important');
    style.setProperty(`border-${side.toLowerCase()}-width`, '0', 'important');
    style.setProperty(`border-${side.toLowerCase()}-left-radius`, '0', 'important');
    style.setProperty(`border-${side.toLowerCase()}-right-radius`, '0', 'important');
  }
}

/** Each part wrapped in bare copies of its ancestors (`path`, from the top). */
function wrapParts(doc: Document, path: Element[], el: Element, ps: Node[][]): string[] {
  return ps.map((part, i) => {
    const first = i === 0;
    const last = i === ps.length - 1;
    // The ancestors from the top: each a copy without its children.
    const chain = path.map((a) => a.cloneNode(false) as Element);
    let top: Element | null = null;
    let inner: Element | null = null;
    for (const c of chain) {
      trimEdges(c, first, last);
      if (inner) inner.append(c);
      else top = c;
      inner = c;
    }
    const holder = inner ?? doc.createElement('div');
    if (!top) top = holder;
    // A table's row goes in its section (thead, tbody…), copied too.
    for (const n of part) {
      let into: Element = holder;
      if (isElement(n) && n.tagName === 'TR' && n.parentElement && n.parentElement !== el) {
        const sec = n.parentElement.cloneNode(false) as Element;
        holder.append(sec);
        into = sec;
      }
      const copy = n.cloneNode(true);
      // (Text at either end of a part: without the line breaks around it.)
      if (copy.nodeType === TEXT) {
        if (n === part[0]) copy.textContent = (copy.textContent ?? '').trimStart();
        if (n === part[part.length - 1]) copy.textContent = (copy.textContent ?? '').trimEnd();
      }
      // The space between two parts was one margin (they collapse); in frames of their own
      // they'd each keep theirs. After a part that has one below (a paragraph, a list…), this
      // one's above goes. (After a table or a div, which have none, it's the only one.)
      const prev = i > 0 ? ps[i - 1]![ps[i - 1]!.length - 1] : undefined;
      if (n === part[0] && prev && isElement(prev) && MARGINED.test(prev.tagName) && isElement(copy) && copy.tagName !== 'TR') {
        (copy as HTMLElement).style?.setProperty('margin-top', '0', 'important');
      }
      into.append(copy);
    }
    return top.outerHTML;
  });
}

function splitRoot(doc: Document, root: Element, fine: boolean): string[] {
  const { path, el, parts: ps } = level(root, fine);
  if (ps.length < 2) return [root.innerHTML.trim()].filter(Boolean);
  return wrapParts(doc, path, el, ps);
}

/** A reply's quote (`ComposeState.quoteHtml`, Gmail's markup) as blocks; null if it isn't one. */
export function splitQuote(quoteHtml: string, parse: Parse = domParse): SplitQuote | null {
  const doc = parse(quoteHtml);
  const quote = doc.body.querySelector('div.gmail_quote > blockquote.gmail_quote');
  if (!quote) return null;
  const attr = doc.body.querySelector('div.gmail_quote > .gmail_attr');
  const attribution = attr ? attr.innerHTML.replace(/(<br\s*\/?>\s*)+$/i, '').trim() || null : null;
  // The original's CSS: kept apart, to go with every block (and out once).
  const css = [...quote.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  quote.querySelectorAll('style').forEach((s) => s.remove());
  // A <body> in the original gives its attributes to the parsed document's: its background.
  const bodyStyle = doc.body.getAttribute('style');
  let root: Element = quote;
  if (bodyStyle) {
    const wrap = doc.createElement('div');
    wrap.setAttribute('style', bodyStyle);
    wrap.append(...quote.childNodes);
    quote.append(wrap);
    root = quote;
  }
  return { attribution, css, blocks: splitRoot(doc, root, false) };
}

// ------------------------------------------------------------- splitting where clicked

/** A place in a block where it can be split: `n` is the element (numbered in document order,
 *  `stamp`), `child` the index among its child nodes, `offset` a place in that child's text
 *  (null: before the child). */
export interface CutPoint {
  n: number;
  child: number;
  offset: number | null;
}

/** A block's HTML with each element numbered (`data-qb`), to find a place in what its frame
 *  shows back in the block. Only for showing it: what's kept and sent is never numbered. */
export function stamp(html: string, parse: Parse = domParse): string {
  const doc = parse(`<div>${html}</div>`);
  const root = doc.body.firstElementChild!;
  root.querySelectorAll('*').forEach((el, i) => el.setAttribute('data-qb', String(i)));
  return root.innerHTML;
}

/** Where a block (as its frame shows it, numbered with `stamp`) can be split, top to bottom:
 *  between its parts at every level (a table's rows, a cell's paragraphs) and between a
 *  paragraph's lines. Not inside side-by-side cells. `y`: in the frame's coordinates. */
export function cutPoints(doc: Document): { y: number; at: CutPoint }[] {
  const out: { y: number; at: CutPoint }[] = [];
  const num = (el: Node | null) => (el && isElement(el) ? Number(el.getAttribute('data-qb') ?? NaN) : NaN);
  const point = (container: Node, child: number, offset: number | null): CutPoint | null => {
    const n = num(container);
    return Number.isNaN(n) ? null : { n, child, offset };
  };
  const before = (node: Node) => (node.parentNode ? point(node.parentNode, [...node.parentNode.childNodes].indexOf(node as ChildNode), null) : null);
  const rectOf = (nodes: Node[]) => {
    const r = doc.createRange();
    r.setStartBefore(nodes[0]!);
    r.setEndAfter(nodes[nodes.length - 1]!);
    return r.getBoundingClientRect();
  };
  const add = (y: number, at: CutPoint | null) => {
    if (at && !out.some((c) => Math.abs(c.y - y) < 3)) out.push({ y, at });
  };
  /** Between a run of text's lines: where each line after the first starts. */
  const lines = (run: Node[]) => {
    const r = doc.createRange();
    r.setStartBefore(run[0]!);
    r.setEndAfter(run[run.length - 1]!);
    const ls: { top: number; bottom: number; left: number }[] = [];
    for (const b of [...r.getClientRects()].sort((a, b) => a.top - b.top)) {
      if (b.width === 0 && b.height === 0) continue;
      const last = ls[ls.length - 1];
      if (last && b.top < last.bottom - 2) {
        last.bottom = Math.max(last.bottom, b.bottom);
        last.left = Math.min(last.left, b.left);
      } else ls.push({ top: b.top, bottom: b.bottom, left: b.left });
    }
    for (let i = 1; i < ls.length; i++) {
      const l = ls[i]!;
      const c = doc.caretRangeFromPoint?.(l.left + 1, (l.top + l.bottom) / 2);
      if (!c) continue;
      const node = c.startContainer;
      const at =
        node.nodeType === TEXT && node.parentNode
          ? point(node.parentNode, [...node.parentNode.childNodes].indexOf(node as ChildNode), c.startOffset)
          : point(node, c.startOffset, null);
      add((ls[i - 1]!.bottom + l.top) / 2, at);
    }
  };
  const walk = (el: Element) => {
    if (SKIP.has(el.tagName) || hidden(el)) return;
    const ps = parts(el, false);
    // Side by side (a row's several cells): not split inside.
    if (el.tagName === 'TR' && (ps[0]?.length ?? 0) > 1) return;
    for (let i = 1; i < ps.length; i++) {
      const prev = rectOf(ps[i - 1]!);
      const next = rectOf(ps[i]!);
      add((prev.bottom + next.top) / 2, before(ps[i]![0]!));
    }
    for (const part of ps) {
      if (part.some((n) => n.nodeType === TEXT || (isElement(n) && INLINE.has(n.tagName)))) lines(part);
      for (const n of part) if (isElement(n) && !INLINE.has(n.tagName)) walk(n);
    }
  };
  walk(doc.body);
  return out.sort((a, b) => a.y - b.y);
}

/** A block split in two at `at` (from `cutPoints`): each half with its own copies of the
 *  elements the place is in, their edges at the cut taken off (the space between stays one
 *  margin; a list after the cut keeps counting). Null when either half would be empty. */
export function splitAt(html: string, at: CutPoint, parse: Parse = domParse): [string, string] | null {
  const doc = parse(`<div>${html}</div>`);
  const root = doc.body.firstElementChild!;
  const els = [...root.querySelectorAll('*')];
  const container = els[at.n];
  if (!container) return null;
  const child = container.childNodes[at.child];
  const r1 = doc.createRange();
  const r2 = doc.createRange();
  r1.setStart(root, 0);
  r2.setEnd(root, root.childNodes.length);
  if (at.offset != null && child?.nodeType === TEXT) {
    r1.setEnd(child, Math.min(at.offset, child.textContent?.length ?? 0));
    r2.setStart(child, Math.min(at.offset, child.textContent?.length ?? 0));
  } else {
    r1.setEnd(container, Math.min(at.child, container.childNodes.length));
    r2.setStart(container, Math.min(at.child, container.childNodes.length));
  }
  // The elements the cut goes through, from the top: copied into both halves.
  const depth: Element[] = [];
  for (let e: Element | null = container; e && e !== root; e = e.parentElement) depth.unshift(e);
  const halves = [r1.cloneContents(), r2.cloneContents()] as const;
  const hold = (f: DocumentFragment) => {
    const d = doc.createElement('div');
    d.append(f);
    return d;
  };
  const left = hold(halves[0]);
  const right = hold(halves[1]);
  // Down the cut in each half: the last child in the left, the first in the right.
  const chain = (h: Element, last: boolean) => {
    const out: Element[] = [];
    let e: Element = h;
    for (let i = 0; i < depth.length; i++) {
      const next = last ? e.lastElementChild : e.firstElementChild;
      if (!next) break;
      out.push(next);
      e = next;
    }
    return out;
  };
  const lc = chain(left, true);
  const rc = chain(right, false);
  lc.forEach((e) => trimEdges(e, true, false));
  rc.forEach((e) => trimEdges(e, false, true));
  // Between two elements: one margin, as before (see `wrapParts`).
  const lastL = (lc[lc.length - 1] ?? left).lastElementChild;
  const firstR = (rc[rc.length - 1] ?? right).firstElementChild;
  if (at.offset == null && lastL && firstR && MARGINED.test(lastL.tagName)) (firstR as HTMLElement).style?.setProperty('margin-top', '0', 'important');
  // A numbered list goes on counting after the cut.
  rc.forEach((e, i) => {
    if (e.tagName !== 'OL') return;
    const was = Number(e.getAttribute('start') ?? 1);
    const before = lc[i]?.tagName === 'OL' ? lc[i]!.querySelectorAll(':scope > li').length : 0;
    // (A list item cut through counts in both: it goes on in the right half.)
    const cutItem = rc[i + 1]?.tagName === 'LI' ? 1 : 0;
    e.setAttribute('start', String(was + before - cutItem));
  });
  const shows = (h: Element) => (h.textContent ?? '').trim().length > 0 || !!h.querySelector('img, hr, table');
  if (!shows(left) || !shows(right)) return null;
  for (const h of [left, right]) h.querySelectorAll('[data-qb]').forEach((e) => e.removeAttribute('data-qb'));
  return [left.innerHTML, right.innerHTML];
}
