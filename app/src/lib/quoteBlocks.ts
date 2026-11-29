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
  const end = () => {
    // No line breaks at either end of a run.
    while (run.length && (isBr(run[0]!) || blank(run[0]!))) run.shift();
    while (run.length && (isBr(run[run.length - 1]!) || blank(run[run.length - 1]!))) run.pop();
    if (run.length) out.push(run);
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
        end();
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

/** A block split one level further; null if it can't be (side-by-side columns, one line). */
export function splitBlock(html: string, parse: Parse = domParse): string[] | null {
  const doc = parse(`<div>${html}</div>`);
  const root = doc.body.firstElementChild;
  if (!root) return null;
  let out = splitRoot(doc, root, false);
  // Text with no blank lines: at each line break.
  if (out.length < 2) out = splitRoot(doc, root, true);
  return out.length >= 2 ? out : null;
}
