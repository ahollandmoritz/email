import { ChevronIcon, CloseIcon } from './Icons';
import { closeFind, findPos, findStep, findText, setFindText } from '../lib/findInMessage';

/** Find in the open message (Ctrl/⌘+F): over the reader pane's top right corner. */
export function FindBar() {
  const close = () => {
    closeFind();
    // Back to the message, so the keys act on it again.
    document.querySelector<HTMLElement>('.pane-reader .reader, .pane-reader .conv-scroll')?.focus({ preventScroll: true });
  };
  return (
    <div class="find-bar" role="search" aria-label="Find in message">
      <input
        type="text"
        placeholder="Find in message"
        aria-label="Find in message"
        spellcheck={false}
        autocomplete="off"
        value={findText()}
        onInput={(e) => setFindText(e.currentTarget.value)}
        onKeyDown={(e) => {
          // The bar's own keys: not the list's or the app's.
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            findStep(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
          } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            e.currentTarget.select();
          }
        }}
      />
      <span class="find-count" aria-live="polite">
        {findText() ? (findPos().total ? `${findPos().index + 1} of ${findPos().total}` : 'None') : ''}
      </span>
      <button class="icon-btn find-prev" title="Previous (Shift+Enter)" aria-label="Previous match" disabled={!findPos().total} onClick={() => findStep(-1)}>
        <ChevronIcon />
      </button>
      <button class="icon-btn find-next" title="Next (Enter)" aria-label="Next match" disabled={!findPos().total} onClick={() => findStep(1)}>
        <ChevronIcon />
      </button>
      <button class="icon-btn" title="Close (Esc)" aria-label="Close find" onClick={close}>
        <CloseIcon />
      </button>
    </div>
  );
}
