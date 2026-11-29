import { Node } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { render } from 'solid-js/web';
import { AutoHeightFrame } from './AutoHeightFrame';
import { buildSrcdoc } from './Reader';
import { splitBlock } from '../lib/quoteBlocks';

// A block of the original in an inline answer (lib/quoteBlocks.ts): shown as the reader shows
// it, in its own frame, and never edited. In the editor's HTML it's only a placeholder,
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
      const button = (label: string, title: string, run: () => void) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'qb-btn';
        b.textContent = label;
        b.title = title;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          run();
        });
        tools.append(b);
        return b;
      };
      const pos = () => (typeof getPos === 'function' ? getPos() : undefined);
      button('Answer here', 'Write under this part (or pick it and press Enter)', () => {
        const p = pos();
        if (p != null) answerAfter(editor.view, p + node.nodeSize);
      });
      // Only where it can be split: several parts stacked inside.
      const parts = splitBlock(html);
      if (parts) {
        button('Split', `Split into ${parts.length} parts, to answer between them`, () => {
          const p = pos();
          if (p == null) return;
          const ids = parts.map(() => blockId());
          opts.add(Object.fromEntries(ids.map((x, i) => [x, parts[i]!])));
          const type = editor.state.schema.nodes[QuoteBlock.name]!;
          const tr = editor.state.tr.replaceWith(
            p,
            p + node.nodeSize,
            ids.map((x) => type.create({ id: x })),
          );
          editor.view.dispatch(tr);
        });
      }
      button('Remove', 'Leave this part out of the reply', () => {
        const p = pos();
        if (p != null) editor.view.dispatch(editor.state.tr.delete(p, p + node.nodeSize));
      });
      dom.append(frame, tools);
      const dispose = render(
        () => <AutoHeightFrame doc={buildSrcdoc(`<style>${opts.css()}</style>${html}`, opts.remote(), BLOCK_FRAME_CSS)} remote={opts.remote()} floor={24} />,
        frame,
      );
      return {
        dom,
        destroy: dispose,
        // The buttons are the block's own; the frame's events aren't the editor's.
        stopEvent: (e) => (e.target as Element | null)?.closest?.('.qb-tools') != null,
        ignoreMutation: () => true,
      };
    };
  },
});

/** An empty paragraph at `at` (just under a block, unless one is there already), with the
 *  cursor in it. */
function answerAfter(view: import('@tiptap/pm/view').EditorView, at: number): boolean {
  const { state } = view;
  const next = state.doc.resolve(at).nodeAfter;
  let tr = state.tr;
  if (!(next?.type.name === 'paragraph' && next.content.size === 0)) {
    tr = tr.insert(at, state.schema.nodes.paragraph!.create());
  }
  tr = tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
  view.dispatch(tr);
  view.focus();
  return true;
}
