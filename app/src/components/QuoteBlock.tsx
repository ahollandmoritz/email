import { Node } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { render } from 'solid-js/web';
import { AutoHeightFrame } from './AutoHeightFrame';
import { CloseIcon } from './Icons';
import { buildSrcdoc } from './Reader';
import { cutPoints, splitAt, stamp, type CutPoint } from '../lib/quoteBlocks';

// A block of the original in an inline answer (lib/quoteBlocks.ts): shown as the reader shows
// it, in its own frame, and never edited. Moving over it shows where a click answers (a line at
// the nearest place it can be split); clicking splits it there, with a line to write in between. In the editor's HTML it's only a placeholder,
// `<blockquote data-quote-block="id"></blockquote>`; its HTML is kept with the draft
// (`ComposeState.inlineQuote`) and put in when the message is built (`inlineHtml`). So the
// original's markup never goes through the editor, nor into the app's own page.

export interface QuoteBlockOptions {
  /** a block's HTML, by id */
  html: (id: string) => string | undefined;
  /** the original's CSS */
  css: () => string;
  /** the original's remote pictures may load (as in the reader) */
  remote: () => boolean;
  /** new blocks (a split): kept, by id */
  add: (blocks: Record<string, string>) => void;
}

/** A split block's height in the whole it came from, by id: where its frame starts. */
const sizeHint = new Map<string, number>();

/** The cursor's line kept where the click was (`anchor`, in the window), while the frames
 *  around it settle to their heights: what's under the pointer doesn't move. Scrolled only as
 *  far as needed to show it, without an anchor (Enter on a picked block) or if it'd be out of
 *  view. */
function reveal(view: import('@tiptap/pm/view').EditorView, anchor: number | null = null): void {
  const go = () => {
    if (view.isDestroyed) return;
    const { node } = view.domAtPos(view.state.selection.from);
    const el = node instanceof Element ? node : node.parentElement;
    const pane = el?.closest<HTMLElement>('.cmp-scroll');
    if (!el || !pane) return;
    const r = el.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    if (anchor != null && anchor >= p.top && anchor + r.height <= p.bottom) pane.scrollTop += r.top - anchor;
    else el.scrollIntoView({ block: 'nearest' });
  };
  go();
  requestAnimationFrame(go);
  for (const ms of [150, 400, 1000]) setTimeout(go, ms);
}

let seq = 0;
/** A block id, unique in its draft. */
export const blockId = () => `q${Date.now().toString(36)}${(seq++).toString(36)}`;

/** In the block's frame: its own margins only, at the composer's width. */
const BLOCK_FRAME_CSS = 'html{overflow:hidden}body{padding:0}';

export const QuoteBlock = Node.create<QuoteBlockOptions>({
  name: 'quoteBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { html: () => undefined, css: () => '', remote: () => false, add: () => {} };
  },

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-quote-block'),
        renderHTML: (attrs) => ({ 'data-quote-block': attrs.id }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'blockquote[data-quote-block]', priority: 100 }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['blockquote', HTMLAttributes];
  },

  addKeyboardShortcuts() {
    return {
      // A block picked (clicked, or reached with the arrows): Enter answers under it.
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        const node = (selection as { node?: { type: { name: string } } }).node;
        if (node?.type.name !== this.name) return false;
        return answerAfter(editor.view, selection.to);
      },
    };
  },

  addNodeView() {
    const opts = this.options;
    return ({ node, getPos, editor }) => {
      const id = node.attrs.id as string;
      const html = opts.html(id) ?? '';
      const dom = document.createElement('div');
      dom.className = 'qb';
      dom.contentEditable = 'false';
      dom.setAttribute('data-quote-block', id);
      const frame = document.createElement('div');
      frame.className = 'qb-frame';
      const tools = document.createElement('div');
      tools.className = 'qb-tools';
      const pos = () => (typeof getPos === 'function' ? getPos() : undefined);
      // × at its top right (on hover): leave this part out.
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'qb-close';
      close.title = 'Leave this part out of the reply';
      close.setAttribute('aria-label', 'Remove this part');
      close.addEventListener('mousedown', (e) => e.preventDefault());
      close.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const p = pos();
        if (p != null) editor.view.dispatch(editor.state.tr.delete(p, p + node.nodeSize));
      });
      const disposeIcon = render(() => <CloseIcon size={10} />, close);
      tools.append(close);
      // Where a click would answer: a line at the nearest place the block can be split, as the
      // pointer moves over it (`cutPoints`), and under it after its last line.
      const cut = document.createElement('div');
      cut.className = 'qb-cut';
      cut.hidden = true;
      cut.innerHTML = '<span>Insert reply</span>';
      dom.append(frame, cut, tools);

      /** Split the block at `at` (`y` down its frame) and answer between the halves; null:
       *  answer under it. */
      const answerAt = (at: CutPoint | null, y: number, anchor: number) => {
        const p = pos();
        if (p == null) return;
        const halves = at ? splitAt(html, at) : null;
        if (!halves) return answerAfter(editor.view, p + node.nodeSize, anchor);
        const ids = halves.map(() => blockId());
        // The halves start at the heights they had in the whole, so nothing moves while their
        // frames load (and the line to write in stays where it was scrolled to).
        const whole = frame.getBoundingClientRect().height;
        sizeHint.set(ids[0]!, y);
        sizeHint.set(ids[1]!, Math.max(24, whole - y));
        opts.add({ [ids[0]!]: halves[0], [ids[1]!]: halves[1] });
        const { schema } = editor.state;
        const type = schema.nodes[QuoteBlock.name]!;
        const first = type.create({ id: ids[0] });
        let tr = editor.state.tr.replaceWith(p, p + node.nodeSize, [first, schema.nodes.paragraph!.create(), type.create({ id: ids[1] })]);
        tr = tr.setSelection(TextSelection.create(tr.doc, p + first.nodeSize + 1));
        editor.view.dispatch(tr);
        editor.view.focus();
        reveal(editor.view, anchor);
      };

      let points: { y: number; at: CutPoint | null }[] | null = null;
      let nearest: { y: number; at: CutPoint | null } | null = null;
      const watch = (f: HTMLIFrameElement) => {
        const doc = f.contentDocument;
        if (!doc) return;
        doc.documentElement.style.cursor = 'pointer';
        const show = (e: MouseEvent) => {
          // (Worked out when the pointer comes in: the frame's layout is settled by then.)
          points ??= [...cutPoints(doc), { y: doc.documentElement.getBoundingClientRect().height, at: null }];
          nearest = points.reduce((a, b) => (Math.abs(b.y - e.clientY) < Math.abs(a.y - e.clientY) ? b : a));
          cut.style.top = `${f.offsetTop + nearest.y}px`;
          cut.hidden = false;
        };
        doc.addEventListener('mousemove', show);
        // A click answers there (not following a link: the quote is to answer, here).
        doc.addEventListener(
          'click',
          (e) => {
            e.preventDefault();
            e.stopPropagation();
            show(e);
            cut.hidden = true;
            // (Where the line was on screen: the reply opens there.)
            if (nearest) answerAt(nearest.at, nearest.y, f.getBoundingClientRect().top + nearest.y);
          },
          true,
        );
      };
      // Made once: the block never changes (a split makes new ones), so the frame never reloads.
      const doc = buildSrcdoc(`<style>${opts.css()}</style>${stamp(html)}`, opts.remote(), BLOCK_FRAME_CSS);
      const remote = opts.remote();
      const floor = sizeHint.get(id) ?? 24;
      sizeHint.delete(id);
      const dispose = render(() => <AutoHeightFrame doc={doc} remote={remote} floor={floor} onLoad={watch} />, frame);
      // The line shows only while the pointer is over this block (the frame's own document
      // never gets a leave event), and where to cut is worked out again each time it comes in.
      dom.addEventListener('mouseenter', () => (points = null));
      dom.addEventListener('mouseleave', () => (cut.hidden = true));
      return {
        dom,
        destroy: () => {
          dispose();
          disposeIcon();
        },
        // The buttons are the block's own; the frame's events aren't the editor's.
        stopEvent: (e) => (e.target as Element | null)?.closest?.('.qb-tools') != null,
        ignoreMutation: () => true,
      };
    };
  },
});

/** An empty paragraph at `at` (just under a block, unless one is there already), with the
 *  cursor in it. */
function answerAfter(view: import('@tiptap/pm/view').EditorView, at: number, anchor: number | null = null): boolean {
  const { state } = view;
  const next = state.doc.resolve(at).nodeAfter;
  let tr = state.tr;
  if (!(next?.type.name === 'paragraph' && next.content.size === 0)) {
    tr = tr.insert(at, state.schema.nodes.paragraph!.create());
  }
  tr = tr.setSelection(TextSelection.create(tr.doc, at + 1));
  view.dispatch(tr);
  view.focus();
  reveal(view, anchor);
  return true;
}
