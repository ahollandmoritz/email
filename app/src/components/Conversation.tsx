import { batch, createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch, untrack } from 'solid-js';
import { showSenderAddress } from '../lib/addresses';
import { createStore, reconcile } from 'solid-js/store';
import { api, errorMessage, events, type MessageSummary, type ThreadSummary } from '../api';
import { createMessageBody } from '../lib/body';
import { longDate, smartDate } from '../lib/format';
import {
  accounts,
  conversationScope,
  folderById,
  includeTrash,
  readChangeCount,
  readerThread,
  selectedThreadId,
  selectThread,
  conversationFocus,
  takeConversationFocus,
} from '../state';
import { ForwardIcon, ImageIcon, PaperclipIcon, ReplyIcon } from './Icons';
import { WhoStrip } from './WhoStrip';
import { AlwaysLoad, Recipients, AttachmentChips, Avatar, BodySkeleton, buildSrcdoc, PlainBody, ReaderEmpty } from './Reader';
import { DRAG } from '../lib/platform';
import { CardActions, HeaderActions, type ActionTarget } from './Actions';
import { pendingSnooze } from './Snooze';
import { searchTag, TagChips, TagDots } from './Tags';
import { runAction } from '../lib/actions';
import { SendState } from './MessageList';
import { AutoHeightFrame } from './AutoHeightFrame';
import { addressMenu } from './AddressMenu';
import { isDraftMessage, openDraftSummary } from '../lib/compose';
import { commandFor } from '../lib/shortcuts';
import { isTextInput } from './ShortcutsSheet';

// ------------------------------------------------------------- auto-height frame

/** Extra CSS for card bodies: compact padding, never scroll inside the frame: the conversation
 * does, down and (for a message wider than the pane) sideways. */
// The message's sides on the card's 18px edge, as the avatar, chips and plain text.
const CARD_FRAME_CSS = 'html{overflow:hidden}body{padding:4px 18px 20px}';


// ------------------------------------------------------------- cards

type Me = { name: string; email: string } | undefined;

function senderLabel(m: MessageSummary, me: Me) {
  if (me && m.fromAddr.toLowerCase() === me.email.toLowerCase()) return 'me';
  return m.fromName || m.fromAddr;
}

/** Replied / forwarded arrows for a message card. */
function Marks(props: { m: MessageSummary }) {
  return (
    <>
      <Show when={props.m.answered}>
        <span class="cm-mark" title="Replied">
          <ReplyIcon size={12} />
        </span>
      </Show>
      <Show when={props.m.forwarded}>
        <span class="cm-mark" title="Forwarded">
          <ForwardIcon size={12} />
        </span>
      </Show>
    </>
  );
}

function CollapsedCard(props: { m: MessageSummary; me: Me; folderTag?: string; onToggle: () => void }) {
  return (
    <button class="card-msg collapsed cm-toggle conv-nav" classList={{ unread: props.m.unread }} aria-expanded="false" onClick={() => props.onToggle()}>
      <span class="unread-dot" />
      <Avatar name={props.m.fromName} addr={props.m.fromAddr} size={28} />
      <span class="cm-from">{senderLabel(props.m, props.me)}</span>
      <span class="cm-snippet">{props.m.snippet ?? ''}</span>
      <Marks m={props.m} />
      <Show when={props.m.hasAttachments}>
        <PaperclipIcon size={13} class="icon cm-clip" />
      </Show>
      <TagDots tags={props.m.tags ?? []} />
      <Show when={props.folderTag}>
        <span class="folder-tag cm-folder">{props.folderTag}</span>
      </Show>
      <SendState m={props.m} class="cm-date" fallback={<span class="cm-date">{smartDate(props.m.date)}</span>} />
    </button>
  );
}

function ExpandedCard(props: { m: MessageSummary; me: Me; folderTag?: string; actions: ActionTarget; onToggle: () => void }) {
  const id = props.m.id;
  const body = createMessageBody(id);
  const detail = () => body.shown()?.d ?? null;
  /** The header, for the strip that stands in for it once scrolled away. */
  let headEl: HTMLElement | undefined;

  // Mark read once the body is actually on screen: once, and only if it wasn't marked read or
  // unread meanwhile (a "Mark as unread" made while it loaded, or after, stands).
  const readAt = readChangeCount();
  let marked = false;
  createEffect(() => {
    if (marked || body.phase() !== 'ready') return;
    marked = true;
    if (untrack(() => props.m.unread) && readChangeCount() === readAt) api.setRead(id, true).catch(() => {});
  });

  return (
    <article class="card-msg expanded" classList={{ unread: props.m.unread }}>
      <WhoStrip
        from={{ name: props.m.fromName || null, addr: props.m.fromAddr }}
        to={detail()?.to ?? []}
        cc={detail()?.cc ?? []}
        bcc={detail()?.bcc}
        known={!!detail()}
        date={props.m.date}
        head={() => headEl}
        attachments={detail()?.attachments.length ?? 0}
        chips={() => headEl?.parentElement?.querySelector('.cm-att .att-chips')}
        actions={<CardActions target={props.actions} />}
      />
      <header
        ref={headEl}
        class="cm-head cm-toggle conv-nav"
        role="button"
        tabIndex={0}
        aria-expanded="true"
        onClick={() => props.onToggle()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
            e.preventDefault();
            props.onToggle();
          }
        }}
        title="Collapse"
      >
        <Avatar name={props.m.fromName} addr={props.m.fromAddr} size={36} />
        <div class="cm-head-text">
          <div class="reader-from-line">
            <span class="reader-from-name" onContextMenu={(e) => addressMenu(e, { name: props.m.fromName || null, addr: props.m.fromAddr })}>
              {props.m.fromName || props.m.fromAddr}
            </span>
            <Show when={props.m.fromName && showSenderAddress()}>
              <span class="reader-from-addr" onContextMenu={(e) => addressMenu(e, { name: props.m.fromName || null, addr: props.m.fromAddr })}>
                &lt;{props.m.fromAddr}&gt;
              </span>
            </Show>
          </div>
          <div class="recips">
            <Show when={detail()} fallback={<span class="recips-label">&nbsp;</span>}>
              {(d) => (
                <>
                  <Recipients to={d().to} cc={d().cc} bcc={d().bcc} known />
                </>
              )}
            </Show>
          </div>
        </div>
        <span class="cm-head-right">
          <span class="cm-head-date">
            <Show when={isDraftMessage(props.m)}>
              <button
                class="link-btn cm-edit-draft"
                onClick={(e) => {
                  e.stopPropagation();
                  openDraftSummary(props.m);
                }}
              >
                Edit draft
              </button>
            </Show>
            <Marks m={props.m} />
            <TagDots tags={props.m.tags ?? []} />
            <Show when={props.folderTag}>
              <span class="folder-tag cm-folder">{props.folderTag}</span>
            </Show>
            <SendState
              m={props.m}
              class="reader-date"
              fallback={
                <time class="reader-date" dateTime={new Date(props.m.date * 1000).toISOString()}>
                  {longDate(props.m.date)}
                </time>
              }
            />
            {/* Overlays the date on hover/focus: no layout change. */}
            <CardActions target={props.actions} />
          </span>
        </span>
      </header>
      {/* Under the header; room kept from the summary so nothing shifts when the detail lands. */}
      <Show when={props.m.hasAttachments || (detail()?.attachments.length ?? 0) > 0}>
        <Show when={(detail()?.attachments.length ?? 0) > 0} fallback={<div class="att-chips att-chips-ph cm-att" />}>
          <div class="cm-att">
            <AttachmentChips messageId={id} list={detail()!.attachments} />
          </div>
        </Show>
      </Show>
      <Show when={body.shown()?.d.hasRemoteContent && !body.shown()?.remote}>
        <div class="remote-banner cm-banner">
          <ImageIcon size={14} />
          <span>Remote images blocked</span>
          <span class="dot-sep">·</span>
          <button class="link-btn" onClick={() => body.loadImages()}>
            Load images
          </button>
          <span class="dot-sep">·</span>
          <AlwaysLoad
            addr={props.m.fromAddr}
            domain={body.shown()?.d.senderDomain ?? null}
            unverified={body.shown()?.d.senderUnverified}
            onPick={(who) => (who === 'domain' ? body.alwaysFromDomain() : body.alwaysFromSender())}
          />
        </div>
      </Show>
      <div class="cm-body">
        <Switch>
          <Match when={body.phase() === 'error'}>
            <div class="body-error">
              <div class="body-error-title">Couldn’t open this message</div>
              <div class="body-error-sub">{body.error()}</div>
              <button class="btn secondary" onClick={() => body.retry()}>
                Try again
              </button>
            </div>
          </Match>
          <Match when={body.shown()}>
            {(s) => (
              <Show when={s().d.html} fallback={<PlainBody text={s().d.text ?? ''} sender={props.m.fromAddr} messageId={props.m.id} />}>
                {(html) => (
                  <AutoHeightFrame doc={buildSrcdoc(html(), s().remote, CARD_FRAME_CSS)} sender={props.m.fromAddr} messageId={props.m.id} remote={s().remote} marks />
                )}
              </Show>
            )}
          </Match>
          <Match when={true}>
            <BodySkeleton downloading={body.phase() === 'downloading'} />
          </Match>
        </Switch>
      </div>
    </article>
  );
}

// ------------------------------------------------------------- conversation

function ConversationView(props: { thread: ThreadSummary; ref?: (el: HTMLElement) => void }) {
  const t = props.thread;
  const [state, setState] = createStore<{
    list: MessageSummary[];
    loaded: boolean;
    error: string | null;
    hiddenOther: number;
    hiddenTrash: number;
  }>({ list: [], loaded: false, error: null, hiddenOther: 0, hiddenTrash: 0 });
  /** Local, temporary reveal of this conversation's hidden messages (resets per conversation). */
  const [revealOther, setRevealOther] = createSignal(false);
  const [revealTrash, setRevealTrash] = createSignal(false);
  /** How many each reveal brought in (for the "Hide N …" label). */
  const [revealedOther, setRevealedOther] = createSignal(0);
  const [revealedTrash, setRevealedTrash] = createSignal(0);
  /** Extra bottom space that lets a reveal keep the reader's card exactly in place. */
  const [spacer, setSpacer] = createSignal(0);
  const [expanded, setExpanded] = createStore<Record<number, boolean>>({});
  const [scrollTarget, setScrollTarget] = createSignal<number | null>(null);
  let scrollEl!: HTMLDivElement;
  let token = 0;
  let initialized = false;
  const seen = new Set<number>();

  const me = createMemo<Me>(() => {
    const f = folderById(t.folderId);
    const a = (accounts() ?? []).find((x) => x.id === f?.accountId);
    return a ? { name: a.displayName, email: a.email } : undefined;
  });

  /**
   * The card the user is looking at (the one crossing the upper third of the viewport,
   * else the topmost visible one) and its offset in the viewport.
   */
  function captureAnchor(): { id: number; offset: number } | null {
    const top = scrollEl.scrollTop;
    const eye = top + scrollEl.clientHeight / 3;
    const cards = [...scrollEl.querySelectorAll<HTMLElement>('.card-slot')];
    const el =
      cards.find((c) => c.offsetTop <= eye && c.offsetTop + c.offsetHeight > eye) ??
      cards.find((c) => c.offsetTop + c.offsetHeight > top);
    return el ? { id: Number(el.dataset.mid), offset: el.offsetTop - top } : null;
  }
  function restoreAnchor(a: { id: number; offset: number } | null) {
    if (!a) return;
    let el = scrollEl.querySelector<HTMLElement>(`[data-mid="${a.id}"]`);
    if (!el) {
      // The anchor card itself was hidden: keep the next card that's still there in place.
      el = [...scrollEl.querySelectorAll<HTMLElement>('.card-slot')].find((x) => x.offsetTop >= a.offset + scrollEl.scrollTop) ?? null;
    }
    if (!el) return;
    const want = el.offsetTop - a.offset;
    const max = scrollEl.scrollHeight - scrollEl.clientHeight;
    // Not enough content below to scroll that far: grow a bottom spacer instead of letting
    // the card jump (stays until another conversation is opened).
    if (want > max) setSpacer((h) => h + Math.ceil(want - max));
    scrollEl.scrollTop = want;
  }

  async function load(opts: { reveal?: boolean } = {}) {
    const my = ++token;
    try {
      const scope = conversationScope() === 'all' || revealOther() ? 'all' : 'folder';
      const trash = includeTrash() || revealTrash();
      const view = await api.getThread(t.id, t.folderId, scope, trash);
      if (my !== token) return;
      const list = view.messages;
      // The core reports folderId = this folder for every message still in it. None left
      // (archived/deleted elsewhere) → the conversation left this folder: blank the reader,
      // regardless of reveals or All mail / Include Trash (those only add other folders).
      if (!list.some((m) => m.folderId === t.folderId)) {
        if (selectedThreadId() === t.id) selectThread(null);
        return;
      }
      // Reveal/hide inserts or removes cards above the reader's eye line: keep it still.
      const anchor = opts.reveal && initialized ? captureAnchor() : null;
      batch(() => {
        if (opts.reveal) {
          // Newly revealed (archived/trashed) mail stays collapsed.
          for (const m of list) if (!seen.has(m.id)) seen.add(m.id);
        }
        setState('list', reconcile(list, { key: 'id' }));
        setState('hiddenOther', view.hiddenOther);
        setState('hiddenTrash', view.hiddenTrash);
        setState('loaded', true);
        setState('error', null);
      });
      restoreAnchor(anchor);
      if (!initialized) {
        initialized = true;
        const newest = list[list.length - 1];
        // One message asked for (a search result kept, a notification): that one, not the newest.
        const asked = takeConversationFocus(t.id);
        const focus = asked != null && list.some((m) => m.id === asked) ? asked : null;
        const open: Record<number, boolean> = {};
        for (const m of list) {
          seen.add(m.id);
          if (m.unread) open[m.id] = true;
        }
        if (focus != null) open[focus] = true;
        else if (newest) open[newest.id] = true;
        setExpanded(reconcile(open));
        const target = focus != null ? list.find((m) => m.id === focus) : (list.find((m) => m.unread) ?? newest);
        setScrollTarget(target?.id ?? null);
      } else {
        // New arrivals while open: expand them if unread.
        for (const m of list) {
          if (!seen.has(m.id)) {
            seen.add(m.id);
            if (m.unread) setExpanded(m.id, true);
          }
        }
      }
    } catch (e) {
      if (my !== token) return;
      setState('error', errorMessage(e));
    }
  }
  void load();

  /** With the keyboard on a Show/Hide button, it stays on that row's new button. */
  async function keepRevealFocus(kind: 'other' | 'trash', change: () => Promise<void>) {
    const keep = !!document.activeElement?.closest(`[data-reveal="${kind}"]`);
    await change();
    if (keep) scrollEl?.querySelector<HTMLElement>(`[data-reveal="${kind}"] .conv-nav`)?.focus({ preventScroll: true });
  }
  function toggleRevealOther() {
    return keepRevealFocus('other', () => {
      if (revealOther()) setRevealOther(false);
      else {
        setRevealedOther(state.hiddenOther);
        setRevealOther(true);
      }
      return load({ reveal: true });
    });
  }
  function toggleRevealTrash() {
    return keepRevealFocus('trash', () => {
      if (revealTrash()) setRevealTrash(false);
      else {
        setRevealedTrash(state.hiddenTrash);
        setRevealTrash(true);
      }
      return load({ reveal: true });
    });
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const folderTag = (m: MessageSummary) => (m.folderId !== t.folderId ? folderById(m.folderId)?.displayName : undefined);
  const metaText = () => {
    let s = plural(state.list.length, 'message', 'messages');
    if (conversationScope() === 'all') s += ' · all mail';
    if (includeTrash()) s += ' · incl. Trash';
    return s;
  };

  // Options changed: refetch the conversation and re-apply the default expansion to the new set.
  createEffect(
    on(
      [conversationScope, includeTrash],
      () => {
        initialized = false;
        seen.clear();
        void load();
      },
      { defer: true },
    ),
  );

  // Asked for while this conversation is already open.
  createEffect(
    on(
      conversationFocus,
      () => {
        if (!state.loaded) return; // the first load takes it
        const id = takeConversationFocus(t.id);
        if (id == null || !state.list.some((m) => m.id === id)) return;
        setExpanded(id, true);
        setScrollTarget(id);
      },
      { defer: true },
    ),
  );

  // Scroll the first relevant card into view once, after it's rendered.
  createEffect(() => {
    const id = scrollTarget();
    if (id == null) return;
    requestAnimationFrame(() => {
      const el = scrollEl.querySelector<HTMLElement>(`[data-mid="${id}"]`);
      const first = state.list[0];
      if (!el || first?.id === id) scrollEl.scrollTop = 0;
      else scrollEl.scrollTop = Math.max(0, el.offsetTop - 16);
      setScrollTarget(null);
    });
  });

  // Live updates: our folder or any folder the conversation touches.
  let refetchTimer: ReturnType<typeof setTimeout> | undefined;
  const unlistenP = events.onMessagesChanged(({ folderIds }) => {
    const touched = folderIds.includes(t.folderId) || state.list.some((m) => folderIds.includes(m.folderId));
    if (!touched) return;
    clearTimeout(refetchTimer);
    refetchTimer = setTimeout(() => void refresh(), 80);
  });
  // Reloads for changes: one at a time. A change during one is caught by a reload right after
  // it, never by dropping it (a sync reporting changes faster than a load takes, as after days
  // away, would otherwise keep the conversation as it was).
  let refreshing = false;
  let refreshAgain = false;
  async function refresh() {
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    try {
      await load();
    } finally {
      refreshing = false;
      if (refreshAgain) {
        refreshAgain = false;
        void refresh();
      }
    }
  }
  // A change while subscribing (a round trip, with the first load already under way) would be
  // missed: load again once listening.
  void unlistenP.then(() => void load());
  onCleanup(() => {
    token++;
    clearTimeout(refetchTimer);
    void unlistenP.then((un) => un());
  });

  // Header actions: read/unread, tags and snooze act on every message being viewed (revealed
  // ones too); archive, delete, move and spam only on those in the folder being viewed (a look
  // at mail revealed from Trash or elsewhere doesn't take it along). Reply, Reply all and
  // Forward start from the newest message that's mail (not a draft, not in Trash or Spam);
  // Star is the newest's.
  const headerTarget = (): ActionTarget | null => {
    if (!state.loaded || state.list.length === 0) return null;
    const newest = state.list[state.list.length - 1]!;
    const role = (m: MessageSummary) => folderById(m.folderId)?.role;
    const replyTo = [...state.list].reverse().find((m) => !isDraftMessage(m) && role(m) !== 'trash' && role(m) !== 'junk') ?? null;
    const here = state.list.filter((m) => m.folderId === t.folderId).map((m) => m.id);
    return {
      ids: state.list.map((m) => m.id),
      removeIds: here.length ? here : undefined,
      folderId: t.folderId,
      anyUnread: state.list.some((m) => m.unread),
      starId: newest.id,
      replyId: replyTo?.id ?? null,
      starred: newest.flagged,
      advance: true,
      tagSets: state.list.map((m) => m.tags ?? []),
      snoozedUntil: pendingSnooze(state.list),
      conversation: { replyFrom: replyTo ? replyTo.fromName || replyTo.fromAddr : null },
    };
  };
  /** One card's own actions; it advances only when that message is the last one here. */
  const cardTarget = (m: MessageSummary): ActionTarget => ({
    ids: [m.id],
    folderId: t.folderId,
    anyUnread: m.unread,
    starId: m.id,
    replyId: m.id,
    starred: m.flagged,
    advance: m.folderId === t.folderId && !state.list.some((x) => x.id !== m.id && x.folderId === t.folderId),
    tagSets: [m.tags ?? []],
    snoozedUntil: pendingSnooze([m]),
  });

  const subject = () => state.list[0]?.subject || t.subject || '(no subject)';
  /** The header (collapsed card or expanded card's head) of message `id`, to give the focus. */
  const headerOf = (id: number) => scrollEl?.querySelector<HTMLElement>(`.card-slot[data-mid="${id}"] .cm-toggle`);
  /** Expand or collapse a message; with the keyboard on its header, the focus stays there. */
  const toggle = (id: number) => {
    const keep = document.activeElement?.closest('.card-slot')?.getAttribute('data-mid') === String(id);
    setExpanded(id, (v) => !v);
    if (keep) queueMicrotask(() => headerOf(id)?.focus({ preventScroll: true }));
  };
  const setAll = (open: boolean) => batch(() => state.list.forEach((m) => setExpanded(m.id, open)));

  // The keyboard among the messages: Enter in the reader goes onto the header of the message
  // in view, ↑/↓ then move between headers (Enter/Space expand or collapse, on the header), Esc
  // goes back to scrolling;
  // the expand/collapse-all key (a toggle) works anywhere while the conversation is shown.
  function onReaderKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    if (target === scrollEl && e.key === 'Enter') {
      const id = captureAnchor()?.id ?? state.list[0]?.id;
      const h = id != null ? headerOf(id) : null;
      if (h) {
        e.preventDefault();
        h.focus();
      }
      return;
    }
    // Esc on a message: back to scrolling the reader (and Esc there, back to the list).
    if (e.key === 'Escape' && target.classList.contains('conv-nav') && !e.shiftKey) {
      e.preventDefault();
      scrollEl.focus({ preventScroll: true });
      return;
    }
    // The messages' headers and the Show/Hide rows among them, in screen order.
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && target.classList.contains('conv-nav')) {
      const heads = [...scrollEl.querySelectorAll<HTMLElement>('.conv-nav')];
      const next = heads[heads.indexOf(target) + (e.key === 'ArrowDown' ? 1 : -1)];
      e.preventDefault();
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: 'nearest' });
      }
    }
  }
  function onGlobalKey(e: KeyboardEvent) {
    if (e.defaultPrevented || isTextInput(e.target) || document.querySelector('.modal-backdrop')) return;
    if (commandFor(e) === 'expand-all') {
      // Any collapsed: open them all; all open: close them all.
      e.preventDefault();
      setAll(state.list.some((m) => !expanded[m.id]));
    }
  }
  window.addEventListener('keydown', onGlobalKey);
  onCleanup(() => window.removeEventListener('keydown', onGlobalKey));

  return (
    <div class="conv-view">
      {/* Subject stays put; only the cards below scroll. */}
      <header class="conv-head reader-band" data-tauri-drag-region={DRAG}>
        <h1 class="reader-subject" title={subject()}>
          {subject()}
        </h1>
        <div class="conv-meta" data-tauri-drag-region={DRAG}>
          <span class="conv-count" data-tauri-drag-region={DRAG}>
            <Show when={state.loaded} fallback={<>&nbsp;</>}>
              {metaText()}
            </Show>
          </span>
          <Show when={headerTarget()}>
            {(x) => (
              <TagChips
                tags={[...new Set(x().tagSets.flat())]}
                onRemove={(k) =>
                  void runAction({ kind: 'tag', keyword: k, on: false }, { ids: x().ids.filter((_, i) => x().tagSets[i]?.includes(k)), folderId: x().folderId, advance: false })
                }
                onOpen={searchTag}
              />
            )}
          </Show>
          <HeaderActions target={headerTarget()} />
        </div>
      </header>
      <div class="conv-scroll" ref={(el) => { scrollEl = el; props.ref?.(el); }} tabIndex={-1} onKeyDown={onReaderKey}>
      <div class="conv-cards">
        <Show when={state.error && !state.loaded}>
          <div class="body-error">
            <div class="body-error-title">Couldn’t load this conversation</div>
            <div class="body-error-sub">{state.error}</div>
            <button class="btn secondary" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </Show>
        <Show when={!state.loaded && !state.error}>
          <div class="card-msg expanded">
            <BodySkeleton downloading={false} />
          </div>
        </Show>
        {/* Rendered in the same pass as the cards (one fetch), fixed height. */}
        <Show when={state.loaded && (revealOther() || state.hiddenOther > 0)}>
          <div class="reveal-row" data-reveal="other">
            <Show
              when={revealOther()}
              fallback={
                <>
                  <span class="reveal-dots" aria-hidden="true">⋯</span>
                  <span class="reveal-text">{plural(state.hiddenOther, 'more message', 'more messages')} in other folders</span>
                  <button class="link-btn conv-nav" onClick={() => void toggleRevealOther()}>
                    Show
                  </button>
                </>
              }
            >
              <button class="link-btn conv-nav" onClick={() => void toggleRevealOther()}>
                Hide {plural(revealedOther(), 'message', 'messages')} from other folders
              </button>
            </Show>
          </div>
        </Show>
        <Show when={state.loaded && (revealTrash() || state.hiddenTrash > 0)}>
          <div class="reveal-row" data-reveal="trash">
            <Show
              when={revealTrash()}
              fallback={
                <>
                  <span class="reveal-dots" aria-hidden="true">⋯</span>
                  <span class="reveal-text">{plural(state.hiddenTrash, 'message', 'messages')} in Trash</span>
                  <button class="link-btn conv-nav" onClick={() => void toggleRevealTrash()}>
                    Show
                  </button>
                </>
              }
            >
              <button class="link-btn conv-nav" onClick={() => void toggleRevealTrash()}>
                Hide {plural(revealedTrash(), 'message', 'messages')} from Trash
              </button>
            </Show>
          </div>
        </Show>
        <For each={state.list}>
          {(m) => (
            <div class="card-slot" data-mid={m.id}>
              <Show
                when={expanded[m.id]}
                fallback={<CollapsedCard m={m} me={me()} folderTag={folderTag(m)} onToggle={() => toggle(m.id)} />}
              >
                <ExpandedCard m={m} me={me()} folderTag={folderTag(m)} actions={cardTarget(m)} onToggle={() => toggle(m.id)} />
              </Show>
            </div>
          )}
        </For>
        <div class="conv-spacer" style={{ height: `${spacer()}px` }} aria-hidden="true" />
      </div>
      </div>
    </div>
  );
}

export function ConversationReader(props: { ref?: (el: HTMLElement) => void }) {
  return (
    <section class="reader conv" aria-label="Conversation">
      <Show when={readerThread()} keyed fallback={<ReaderEmpty />}>
        {(t) => <ConversationView thread={t} ref={props.ref} />}
      </Show>
    </section>
  );
}
