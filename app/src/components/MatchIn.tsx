import { createSignal, For, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { ALL_SEARCH_FIELDS, SEARCH_FIELDS, searchFields, setSearchFields, toggleSearchField } from '../state';
import { DRAG, platform } from '../lib/platform';
import { placeNear, useDismiss } from './Actions';
import { CheckIcon, ChevronIcon } from './Icons';

// "Match in": what plain words in a search are looked for in. A button saying what's ticked,
// and a list to tick them in, any of them together, as the chips were: it stays open while
// ticking. ⌥/Alt-click: only that one. Everything ticks them all, or unticks them all.

const MENU_W = 200;
const ALT = platform === 'macos' ? '⌥' : 'Alt';

const all = () => searchFields().length === ALL_SEARCH_FIELDS.length;
/** What's ticked, in the list's order: "Everything" when all are. */
const summary = () => (all() ? 'Everything' : !searchFields().length ? 'Nothing' : SEARCH_FIELDS.filter((f) => searchFields().includes(f.field)).map((f) => f.label).join(', '));

export function MatchIn() {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  return (
    <div class="search-fields" data-tauri-drag-region={DRAG}>
      <span class="search-fields-label" data-tauri-drag-region={DRAG}>
        Match in
      </span>
      <button
        class="search-in"
        classList={{ 'menu-target': !!anchor() }}
        aria-haspopup="menu"
        aria-expanded={!!anchor()}
        title={`Plain words are looked for in: ${summary().toLowerCase()}`}
        onClick={(e) => setAnchor(anchor() ? null : e.currentTarget)}
      >
        {/* (A fixed width: what's ticked never moves what's beside it.) */}
        <span class="search-in-label">{summary()}</span>
        <ChevronIcon size={11} class="icon search-in-chev" />
      </button>
      <Show when={anchor()}>
        {(a) => (
          <MatchMenu
            anchor={a()}
            onClose={(refocus) => {
              const el = a();
              setAnchor(null);
              if (refocus) el.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}

function MatchMenu(props: { anchor: HTMLElement; onClose: (refocus: boolean) => void }) {
  let el: HTMLDivElement | undefined;
  const [pos, setPos] = createSignal(placeNear(props.anchor, MENU_W, 200));
  const reposition = () => {
    const r = props.anchor.getBoundingClientRect();
    const p = placeNear(props.anchor, MENU_W, el?.offsetHeight || 200);
    // Under the button's left edge (it's at the band's left).
    setPos({ ...p, left: Math.max(8, Math.min(window.innerWidth - MENU_W - 8, r.left)) });
  };
  useDismiss(() => el, props.anchor, () => props.onClose(false), reposition);
  onMount(() =>
    queueMicrotask(() => {
      reposition();
      el?.querySelector<HTMLElement>('.vm-item')?.focus();
    }),
  );
  const row = (checked: () => boolean, label: string, title: string, onPick: (e: MouseEvent) => void) => (
    <button role="menuitemcheckbox" aria-checked={checked()} class="vm-item" title={title} onClick={onPick}>
      <span class="vm-check" classList={{ on: checked() }} aria-hidden="true">
        <Show when={checked()}>
          <CheckIcon size={11} />
        </Show>
      </span>
      <span class="vm-label">{label}</span>
    </button>
  );
  return (
    <Portal>
      <div
        ref={el}
        class="view-menu match-menu"
        role="menu"
        aria-label="Match in"
        style={{ left: `${pos().left}px`, top: `${pos().top}px`, right: 'auto', width: `${MENU_W}px` }}
        onKeyDown={(e) => {
          e.stopPropagation();
          const list = [...(el?.querySelectorAll<HTMLElement>('.vm-item') ?? [])];
          const i = list.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Escape') {
            e.preventDefault();
            props.onClose(true);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
          }
        }}
      >
        {row(all, 'Everything', 'Look for plain words everywhere (again: nowhere, to tick one or two)', () =>
          setSearchFields(all() ? [] : ALL_SEARCH_FIELDS),
        )}
        <div class="vm-sep" />
        <For each={SEARCH_FIELDS}>
          {(f) =>
            row(
              () => searchFields().includes(f.field),
              f.label,
              `Match plain words in ${f.label.toLowerCase()} · ${ALT}-click: only ${f.label.toLowerCase()}`,
              (e) => toggleSearchField(f.field, e.altKey),
            )
          }
        </For>
      </div>
    </Portal>
  );
}
