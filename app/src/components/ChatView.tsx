import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { api, errorMessage, type Attachment, type FileInfo, type MessageSummary } from '../api';
import { PICTURE, commonTail, mayBeReaction, newText, reactionEmoji, withoutSignOff, withoutTail } from '../lib/chat';
import { chatSends, GMAIL_LIMIT, QUOTE_STYLE, reopen, sendingToast, sendReplyNow, undoSeconds } from '../lib/compose';
import { onFileDropOn, pickFiles } from '../lib/windows';
import { pastedPictures, scalePicture } from '../lib/pictures';
import { dayLabel, fmtSize } from '../lib/format';
import { accountMark, accounts, accountTitle, folderById } from '../state';
import { accountLogo } from '../lib/accountLogos';
import { t } from '../locales';
import { showToast } from './Toast';
import { ArrowUpIcon, CloseIcon, PaperclipIcon, SmileIcon } from './Icons';
import { EmojiPicker } from './EmojiPicker';
import { useRowMenu, type ActionTarget } from './Actions';
import { htmlText, ownText, PictureView } from './ChatText';
import { Bubble, Unseen, type Shown, type Where } from './ChatBubble';

// A conversation as a chat (#131): the same messages, drawn as bubbles with only what each one
// adds, and a box at the bottom that sends an ordinary reply. Nothing about the mail changes:
// it's how this conversation is shown, marked with a keyword on one of its messages
// (`Core::set_chat`) so every device shows it so, and Chats lists it; where the server keeps no
// keywords, remembered on this computer.


type Me = { name: string; email: string } | undefined;

/** The emoji a reaction offers first (#131); + opens the picker for any other. */
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export function ChatView(props: {
  threadId: number;
  messages: MessageSummary[];
  me: Me;
  /** The folder it was opened from: a message elsewhere says where it is. */
  here: number;
  /** A message's own actions, as its card has them. */
  actions: (m: MessageSummary) => ActionTarget;
  /** Something was sent: the conversation looks again (the reply's copy in Sent joins it). */
  onSent: () => void;
  ref?: (el: HTMLElement) => void;
}) {
  /** Each message's whole text, once its body is in. */
  const [texts, setTexts] = createStore<Record<number, string>>({});
  /** What's being sent, before its copy is in (see addPending). */
  type Pending = { m: MessageSummary; text: string; files: Attachment[]; known: Set<number>; real: number | null };
  const [pending, setPending] = createSignal<Pending[]>([]);
  const mine = (m: MessageSummary) =>
    folderById(m.folderId)?.role === 'sent' || (!!props.me && m.fromAddr.toLowerCase() === props.me.email.toLowerCase());
  /** Where a message is, when not in the folder the chat was opened from (a single one archived
   *  or moved stays in the chat, so it says where it went). Not the user's own in Sent: that's
   *  where they always are. */
  const whereOf = (m: MessageSummary): Where | null => {
    if (m.folderId === props.here) return null;
    const f = folderById(m.folderId);
    if (f?.role === 'sent' && mine(m)) return null;
    return { name: f?.displayName ?? t('conversationView.anotherFolder'), role: f?.role ?? null };
  };

  // ---- what's read and shown: the newest messages, as many as fill the chat and a screen more,
  // older ones as it's scrolled up. A long conversation's messages can be large (every reply
  // carrying the pictures quoted before it), so they're not all read at once.
  const BATCH = 5;
  /** The oldest message shown: it and those after it are the bubbles. */
  const [fromId, setFromId] = createSignal<number | null>(null);
  let lastFrom = 0;
  const fromIdx = createMemo(() => {
    const list = props.messages;
    const id = fromId();
    const at = id == null ? -1 : list.findIndex((m) => m.id === id);
    if (at >= 0) return (lastFrom = at);
    if (id != null) return (lastFrom = Math.max(0, Math.min(lastFrom, list.length - 1)));
    // At first: the newest few, and every one not read yet.
    const unread = list.findIndex((m) => m.unread);
    return (lastFrom = Math.max(0, Math.min(list.length - BATCH, unread < 0 ? list.length : unread)));
  });
  createEffect(() => {
    const list = props.messages;
    if (fromId() == null && list.length) setFromId(list[fromIdx()]!.id);
  });
  /** The oldest bubble: older ones read come in above all at once, once they're all read, so
   *  what's in sight moves once (and is put back) rather than with each. */
  const [bubblesFromId, setBubblesFromId] = createSignal<number | null>(null);
  const bubblesFrom = createMemo(() => {
    const id = bubblesFromId();
    const at = id == null ? -1 : props.messages.findIndex((m) => m.id === id);
    return at >= 0 ? Math.max(at, fromIdx()) : fromIdx();
  });
  /** Read but not shown: what the bubbles are compared with (the message before the oldest, and
   *  those they reply to) when it's older than them. */
  const comparedOnly = createMemo(() => {
    const list = props.messages;
    const start = fromIdx();
    const ids = new Set<number>();
    if (start > 0) ids.add(list[start - 1]!.id);
    const index = new Map(list.map((m, i) => [m.id, i]));
    for (const m of list.slice(start)) {
      const r = m.repliesTo != null ? index.get(m.repliesTo) : undefined;
      if (r != null && r < start) ids.add(m.repliesTo!);
    }
    return list.filter((m) => ids.has(m.id));
  });

  /** Every bubble's text: what's new against the messages before it, then without the closing
   *  lines all of a sender's messages share (their signature, learned from what they wrote above
   *  each quote). A message waits for the texts of those before it. */
  const shown = createMemo(() => {
    const out = new Map<number, Shown>();
    const own = new Map<number, string>();
    const bySender = new Map<string, number[]>();
    const list = props.messages;
    const index = new Map(list.map((m, i) => [m.id, i]));
    for (let i = fromIdx(); i < list.length; i++) {
      const m = list[i]!;
      const full = texts[m.id];
      if (full == null) continue;
      // Compared with the message before it and the one it replies to: what it quotes is in
      // them (each quoting those before), so the rest of the conversation needn't be read.
      const earlier: string[] = [];
      const r = m.repliesTo != null ? index.get(m.repliesTo) : undefined;
      if (r != null && r < i - 1) {
        const t = texts[m.repliesTo!];
        if (t == null) continue;
        earlier.push(t);
      }
      if (i > 0) {
        const t = texts[list[i - 1]!.id];
        if (t == null) continue;
        earlier.push(t);
      }
      const n = newText(full, earlier);
      out.set(m.id, { text: n.text, full, cut: n.cut });
      own.set(m.id, n.own);
      const k = m.fromAddr.toLowerCase();
      bySender.set(k, [...(bySender.get(k) ?? []), m.id]);
    }
    for (const ids of bySender.values()) {
      const tail = commonTail(ids.map((id) => own.get(id)!));
      if (!tail.length) continue;
      for (const id of ids) {
        const s = out.get(id)!;
        const text = withoutTail(s.text, tail);
        if (text !== s.text) out.set(id, { ...s, text, cut: true });
      }
    }
    // A signature under the writer's name and a sign-off, where it wasn't learned.
    for (const m of props.messages) {
      const s = out.get(m.id);
      if (!s) continue;
      const text = withoutSignOff(s.text, m.fromName);
      if (text !== s.text) out.set(m.id, { ...s, text, cut: true });
    }
    for (const p of pending()) out.set(p.m.id, { text: p.text, full: p.text, cut: false });
    return out;
  });

  // ---- reactions (#131): shown on the message they answer, not as bubbles of their own
  /** Each reaction: the earlier message here it answers (its In-Reply-To; not a reaction itself)
   *  and its emoji. One sent as a reaction (Gmail's format, RFC 9078's), or a reply that is only
   *  an emoji (one to three, its quote and signature gone), as programs without reactions send. */
  const reactions = createMemo(() => {
    const out = new Map<number, { on: number; emoji: string }>();
    const index = new Map(props.messages.map((m, i) => [m.id, i]));
    props.messages.forEach((m, i) => {
      const on = m.repliesTo;
      if (on == null || (index.get(on) ?? i) >= i || out.has(on)) return;
      const s = shown().get(m.id);
      const emoji = m.reaction || (s ? reactionEmoji(s.text) : null);
      if (emoji) out.set(m.id, { on, emoji });
    });
    return out;
  });
  /** Each bubble's reactions, in the order they came. */
  const reactionsOn = createMemo(() => {
    const out = new Map<number, { m: MessageSummary; emoji: string }[]>();
    for (const m of props.messages) {
      const r = reactions().get(m.id);
      if (r) out.set(r.on, [...(out.get(r.on) ?? []), { m, emoji: r.emoji }]);
    }
    return out;
  });
  /** Bubbles whose reactions are shown as messages too (their badge clicked). */
  const [revealed, setRevealed] = createSignal(new Set<number>());
  /** Messages that came in while the chat is open, until their body is in (at most a few
   *  seconds): one may turn out to be a reaction, so it isn't shown as a bubble first. */
  const [arriving, setArriving] = createSignal(new Set<number>());
  /** Messages that came in while the chat is open: they slide in (older ones loaded above don't). */
  const cameIn = new Set<number>();
  {
    let seen: Set<number> | null = null;
    createEffect(
      on(
        () => props.messages,
        (list) => {
          if (seen) for (const m of list) if (!seen.has(m.id)) cameIn.add(m.id);
          const fresh = seen ? list.filter((m) => !seen!.has(m.id) && !m.hasBody).map((m) => m.id) : [];
          seen = new Set(list.map((m) => m.id));
          if (!fresh.length) return;
          setArriving(new Set([...arriving(), ...fresh]));
          setTimeout(() => setArriving(new Set([...arriving()].filter((id) => !fresh.includes(id)))), 5000);
        },
      ),
    );
  }
  // ---- what's being sent: a bubble at once, as it will be (greyed, "Sending…"), while the core
  // queues it (that can wait for it a moment). Its copy in Sent takes its place once that copy's
  // text is in, so the bubble neither blanks nor moves.
  let pendingSeq = 0;
  /** Copies that took a stand-in's place: they don't slide in again. */
  const replaced = new Set<number>();
  function addPending(to: MessageSummary, body: string, files: FileInfo[]): number {
    const id = -++pendingSeq;
    const minesNow = props.messages.filter(mine);
    const m: MessageSummary = {
      ...to,
      id,
      // Where the user's own are (Sent), so it's theirs and says nothing about where it is.
      folderId: minesNow[minesNow.length - 1]?.folderId ?? props.here,
      fromName: props.me?.name ?? '',
      fromAddr: props.me?.email ?? '',
      date: Math.floor(Date.now() / 1000),
      unread: false,
      sending: true,
      sendFailed: false,
      repliesTo: to.id,
      hasBody: true,
    };
    const image = (n: string) => /\.(png|jpe?g|gif|webp)$/i.exec(n)?.[1]?.toLowerCase().replace('jpg', 'jpeg');
    const atts = files.map((f, index) => ({ index, name: f.name, mime: image(f.name) ? `image/${image(f.name)}` : 'application/octet-stream', size: f.size, downloaded: true }) as Attachment);
    cameIn.add(id);
    setPending([...pending(), { m, text: newText(htmlText(body), []).text, files: atts, known: new Set(minesNow.map((x) => x.id)), real: null }]);
    return id;
  }
  const dropPending = (id: number) => setPending(pending().filter((p) => p.m.id !== id));
  // ---- sends that can still be taken back: Undo on the bubble (beside a reply's "Sending…", or
  // by the reaction on the bubble reacted to), not in a toast over the box. `on`: the bubble (a
  // reply's stand-in, until its copy in Sent, `real`, takes its place); `away`: what Undo does
  // once the chat is closed, where a toast offers it for the time left. A reply's Undo is there
  // with its bubble, before the core has queued it (`qid` null: that can wait a moment behind
  // other reads): taken back then, it's canceled as soon as it's queued (`early`), and never goes.
  type Undoable = { key: number; qid: number | null; sendAt: number; on: number; real: number | null; react: boolean; undone: () => void; away: (draft: unknown) => void };
  const [undoable, setUndoable] = createSignal<Undoable[]>([]);
  const forget = (key: number) => setUndoable(undoable().filter((u) => u.key !== key));
  /** Replies taken back before they were queued, by key. */
  const early = new Set<number>();
  let closed = false;
  function offerUndo(u: Undoable) {
    // As the toast: none for a send with (next to) no wait.
    if (u.sendAt - Date.now() < 1000) return;
    // (Its copy may be in already.)
    setUndoable([...undoable(), { ...u, real: u.real ?? pending().find((p) => p.m.id === u.on)?.real ?? null }]);
    if (u.qid != null) setTimeout(() => forget(u.key), u.sendAt - Date.now());
  }
  /** The reply offered as `key` is queued: Undo cancels it, until it goes. */
  function queued(key: number, qid: number, sendAt: number) {
    if (!undoable().some((u) => u.key === key)) return;
    if (sendAt - Date.now() < 1000) return forget(key);
    setUndoable(undoable().map((u) => (u.key === key ? { ...u, qid, sendAt } : u)));
    setTimeout(() => forget(key), sendAt - Date.now());
  }
  function undo(u: Undoable) {
    forget(u.key);
    if (u.qid == null) {
      early.add(u.key);
      u.undone();
      return;
    }
    void api.cancelSend(u.qid).then(u.undone, (e) => showToast({ kind: 'error', text: errorMessage(e) }));
  }
  /** A reply whose copy turned out to be a reaction (only an emoji): the bubble it's shown on. */
  const reactsOn = (u: Undoable) => (u.real != null ? (reactions().get(u.real)?.on ?? null) : null);
  /** Undo for a reply's bubble `id` (its stand-in or its copy). */
  const replyUndo = (id: number) => undoable().find((u) => !u.react && reactsOn(u) == null && (u.on === id || u.real === id));
  /** Undo beside the reactions on bubble `id`: one sent from its menu, or a reply of only an emoji. */
  const reactUndo = (id: number) => undoable().find((u) => (u.react ? u.on === id : reactsOn(u) === id));
  onCleanup(() => {
    closed = true;
    for (const u of undoable()) if (u.qid != null) sendingToast(u.qid, u.sendAt, u.away);
  });
  // ---- how a send ends, on its bubble while the chat is open: "Sending…" becomes its time, so no
  // "Sent" toast; refused, "Couldn't send" and why, with Edit (its text back in the box), in place
  // of the toast over the box. Closed, the chat lets go of them, and the toasts say it.
  const claimed = new Set<number>();
  /** Stand-ins' copies in Sent (see the effect that finds them), for a failure after it's gone. */
  const realOf = new Map<number, number>();
  type Failed = { on: number; message: string; edit: () => void };
  const [failed, setFailed] = createSignal<Failed[]>([]);
  function claim(qid: number, onFailed: ((message: string | null) => void) | null) {
    claimed.add(qid);
    chatSends.set(qid, onFailed);
  }
  onCleanup(() => {
    for (const qid of claimed) chatSends.delete(qid);
  });
  const failedOn = (id: number) => failed().find((f) => f.on === id || realOf.get(f.on) === id);
  // Its copy in Sent: the user's newest not there when it was sent. Hidden (its body read) until
  // its text is in; then it's shown, where its stand-in was, without sliding in again.
  createEffect(
    on(
      () => props.messages,
      (msgs) => {
        const ps = untrack(pending);
        if (!ps.some((p) => p.real == null)) return;
        const taken = new Set(ps.map((p) => p.real));
        let changed = false;
        const next = ps.map((p) => {
          if (p.real != null) return p;
          const real = msgs.find((m) => m.id > 0 && mine(m) && !p.known.has(m.id) && !taken.has(m.id));
          if (!real) return p;
          taken.add(real.id);
          replaced.add(real.id);
          realOf.set(p.m.id, real.id);
          changed = true;
          return { ...p, real: real.id };
        });
        if (changed) {
          setPending(next);
          setUndoable(untrack(undoable).map((u) => (u.real == null ? { ...u, real: next.find((p) => p.m.id === u.on)?.real ?? null } : u)));
        }
      },
    ),
  );
  createEffect(() => {
    const s = shown();
    const ps = pending();
    if (ps.some((p) => p.real != null && s.has(p.real))) setPending(ps.filter((p) => p.real == null || !s.has(p.real)));
  });
  /** Not a bubble: a reaction (unless its bubble's are shown); and, until that's known, a
   *  message just come in without its body, or one whose first words are emoji while its text
   *  is read, so a reaction doesn't show as a bubble and then go. */
  const hidden = (m: MessageSummary) => {
    if (pending().some((p) => p.real === m.id)) return true;
    const r = reactions().get(m.id);
    if (r) return !revealed().has(r.on);
    if (!m.hasBody && arriving().has(m.id)) return true;
    return !shown().has(m.id) && mayBeReaction(m.snippet);
  };
  /** The messages shown as bubbles, and those being sent. */
  const list = createMemo(() => [...props.messages.slice(bubblesFrom()).filter((m) => !hidden(m)), ...pending().map((p) => p.m)]);

  const people = createMemo(() => new Set(props.messages.filter((m) => !mine(m) && !reactions().has(m.id)).map((m) => m.fromAddr.toLowerCase())).size);
  /** A bubble chosen to answer (Reply on its menu), and what of it: the part selected, else
   *  all it shows. Shown over the box, and quoted in the reply. */
  const [answering, setAnswering] = createSignal<{ id: number; text: string } | null>(null);
  /** The newest message from someone else that isn't a reaction (else the newest). */
  const newest = createMemo(() => {
    const msgs = list();
    return [...msgs].reverse().find((m) => !mine(m) && !reactions().has(m.id)) ?? msgs[msgs.length - 1] ?? null;
  });
  /** While something is written in the box: the message it was answering when writing began. A
   *  message coming in meanwhile doesn't change what the reply answers (a 👍 meant for what was
   *  read isn't put on what wasn't). */
  const [held, setHeld] = createSignal<number | null>(null);
  /** The message the box answers: the one chosen, else the one held while writing, else the
   *  newest from someone else (else the newest). */
  const replyTo = createMemo(() => {
    const msgs = list();
    const chosen = answering();
    const h = held();
    return (chosen && msgs.find((m) => m.id === chosen.id)) || (h != null && msgs.find((m) => m.id === h)) || newest();
  });
  /** The chosen bubble, while it's still in the conversation. */
  const answered = createMemo(() => {
    const a = answering();
    return a && list().some((m) => m.id === a.id) ? a : null;
  });
  function answer(id: number, text: string) {
    setAnswering({ id, text: ownText(text).trim() });
    box?.focus();
  }
  /** The account the reply goes from (the conversation's): its marker by the box, as in the rail. */
  const account = createMemo(() => {
    const id = folderById(replyTo()?.folderId ?? -1)?.accountId;
    return accounts()?.find((a) => a.id === id);
  });
  const firstName = (m: MessageSummary) => (m.fromName || m.fromAddr).split(/[\s@]/)[0];

  // Laid out: a divider before each new day, and messages from one person within a few minutes
  // of each other as one group (one avatar, one time, their corners joined).
  const layout = createMemo(() => {
    const out = new Map<number, { day: string | null; first: boolean; last: boolean }>();
    const msgs = list();
    const dayOf = (m: MessageSummary) => new Date(m.date * 1000).toDateString();
    const together = (a: MessageSummary | undefined, b: MessageSummary | undefined) =>
      !!a && !!b && a.fromAddr.toLowerCase() === b.fromAddr.toLowerCase() && Math.abs(b.date - a.date) < 5 * 60 && dayOf(a) === dayOf(b);
    msgs.forEach((m, i) => {
      const prev = msgs[i - 1];
      const newDay = !prev || dayOf(prev) !== dayOf(m);
      out.set(m.id, { day: newDay ? dayLabel(m.date) : null, first: newDay || !together(prev, m), last: !together(m, msgs[i + 1]) });
    });
    return out;
  });
  const at = (id: number) => layout().get(id) ?? { day: null, first: true, last: true };
  // The groups (runs), each in a box of its own: its bubbles all as wide as its widest, one block.
  const runs = createMemo(() => {
    const out: MessageSummary[][] = [];
    for (const m of list()) {
      if (at(m.id).first || !out.length) out.push([m]);
      else out[out.length - 1]!.push(m);
    }
    return out;
  });
  /** The runs by their first message: a run's bubbles stay as they are while runs come in above
   *  it (older messages) or it grows (a new one). */
  const runKeys = createMemo(() => runs().map((r) => r[0]!.id), [], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  const runById = createMemo(() => new Map(runs().map((r) => [r[0]!.id, r])));

  // ---- scrolling: opened at the newest; kept there while it is, as bodies load and replies come
  let scrollEl!: HTMLDivElement;
  let inner!: HTMLDivElement;
  let stick = true;
  // Followed until the user moves up, and again once they're back at the end. (Not told by the
  // distance alone: a scroll event comes a moment after the scroll, and a bubble filled in
  // meanwhile would look like the user leaving the end.)
  let lastTop = 0;
  const onScroll = () => {
    const top = scrollEl.scrollTop;
    if (scrollEl.scrollHeight - top - scrollEl.clientHeight < 48) stick = true;
    else if (top < lastTop) stick = false;
    lastTop = top;
    tidySoon();
    if (top - reserve < scrollEl.clientHeight * 2) older();
  };
  // Room over the bubbles for the older messages not shown yet (`chat-before`, drawn as faint
  // bubbles): their number times the bubbles' height so far, set while the chat is at its
  // newest, where it moves nothing in sight. As they come in above, and as anything above what's
  // in sight changes height, the room gives or takes the difference, so nothing in sight moves
  // and the scroll position isn't set: WebKitGTK stops a flick where it's set, which made
  // scrolling back through a long chat stop at every few messages. It's set only when the room
  // runs out (more came than was kept), and to take away what's left once all are in, a moment
  // after scrolling stops, when that moves nothing either.
  let reserveEl: HTMLDivElement | undefined;
  let reserve = 0;
  const setReserve = (px: number) => {
    reserve = Math.max(0, px);
    if (reserveEl) reserveEl.style.height = `${reserve}px`;
  };
  const estimate = () => {
    const n = props.messages.slice(0, bubblesFrom()).filter((m) => !reactions().has(m.id)).length;
    const rows = inner?.querySelectorAll<HTMLElement>('.chat-row');
    if (!n || !rows?.length) return 0;
    const span = rows[rows.length - 1]!.getBoundingClientRect().bottom - rows[0]!.getBoundingClientRect().top;
    // A little more than they'd take at the bubbles' height so far: running out means setting the
    // scroll, while what's left over goes once they're all in.
    return n * Math.max(48, span / rows.length) * 1.25 + 48;
  };
  let tidyTimer: ReturnType<typeof setTimeout> | undefined;
  const tidySoon = () => {
    clearTimeout(tidyTimer);
    tidyTimer = setTimeout(tidy, 250);
  };
  onCleanup(() => clearTimeout(tidyTimer));
  /** All in: what's left of the room above the view goes, so nothing in sight moves (any of it
   *  in sight stays, without its faint bubbles, till the view moves off it). */
  const tidy = () => {
    if (!scrollEl || !reserve || stick || bubblesFrom() > 0) return;
    const cut = Math.min(reserve, scrollEl.scrollTop);
    if (!cut) return;
    setReserve(reserve - cut);
    scrollTo(scrollEl.scrollTop - cut);
  };
  /** Scrolled by the chat itself: noted, so its scroll event isn't taken for the user's (the
   *  room above shrinking moves the end up, which isn't the user leaving it). */
  const scrollTo = (top: number) => {
    scrollEl.scrollTop = top;
    lastTop = scrollEl.scrollTop;
  };
  const toBottom = () => {
    if (scrollEl) scrollTo(scrollEl.scrollHeight);
  };
  // A bubble acted on (archived, tagged…) stays where it was on screen while the change lands,
  // whatever grows around it (its folder's mark), rather than the end being followed.
  // Held by its message, so it's found again should its bubble be made anew. A scroll since
  // (the user's, or a bubble keeping its own button in place) moves where it's held.
  let anchor: { mid: string; top: number; until: number; at: number } | null = null;
  const rowOf = (mid: string) => inner?.querySelector<HTMLElement>(`.chat-row[data-mid="${mid}"]`) ?? null;
  const holdPlace = (el: HTMLElement, ms = 5000) => {
    const row = el.closest<HTMLElement>('.chat-row');
    if (row?.dataset.mid) anchor = { mid: row.dataset.mid, top: row.getBoundingClientRect().top, until: performance.now() + ms, at: scrollEl.scrollTop };
  };
  /** Puts the held bubble back where it was on screen; false when none is held. */
  const keepPlace = () => {
    const row = anchor && performance.now() < anchor.until ? rowOf(anchor.mid) : null;
    if (!anchor || !row) {
      anchor = null;
      return false;
    }
    anchor.top -= scrollEl.scrollTop - anchor.at;
    const by = row.getBoundingClientRect().top - anchor.top;
    // The room above gives or takes it (more room only while older ones are still to come: in a
    // short chat, the bubbles sit at the bottom and move up as one comes in under them); the
    // scroll only what the room can't.
    const room = by > 0 ? Math.min(by, reserve) : bubblesFrom() > 0 ? by : 0;
    if (room) setReserve(reserve - room);
    if (Math.abs(by - room) >= 1) scrollTo(scrollEl.scrollTop + by - room);
    anchor.at = scrollEl.scrollTop;
    return true;
  };
  const ro = new ResizeObserver(() => {
    if (!keepPlace() && stick) {
      setReserve(estimate());
      toBottom();
    }
    older();
  });
  onCleanup(() => ro.disconnect());
  // Older messages: once every one read has its text (so what they fill is known), the next
  // few while they fill less than the chat and two screens more, or the chat is scrolled to
  // within two screens of its top, so they're mostly in before the top is reached. Read, they
  // come in above all at once, the bubble at the top staying where it is on screen. What's above
  // the view is measured where it will be: the held bubble put back, or the end while it's
  // followed (the chat is scrolled there after the layout, and bodies already read come in
  // before it).
  const settled = () => props.messages.slice(fromIdx()).every((m) => shown().has(m.id));
  const older = () => {
    if (!scrollEl || !settled()) return;
    keepPlace();
    const room = scrollEl.clientHeight;
    if (!room) return;
    const i = fromIdx();
    if (bubblesFrom() > i) {
      // A bubble already held (one acted on, opened) stays the one held.
      const top = inner.querySelector<HTMLElement>('.chat-row');
      if (anchor) anchor.until = Math.max(anchor.until, performance.now() + 1000);
      else if (top && !stick) holdPlace(top, 1000);
      setBubblesFromId(props.messages[i]!.id);
      return;
    }
    if (i <= 0) return tidySoon();
    // (What the bubbles fill, and how far above what's in sight they go: not the room kept.)
    const above = (stick ? scrollEl.scrollHeight - room : scrollEl.scrollTop) - reserve;
    if (scrollEl.scrollHeight - reserve >= room * 3 && above > room * 2) return;
    if (bubblesFromId() == null) setBubblesFromId(props.messages[i]!.id);
    setFromId(props.messages[Math.max(0, i - BATCH)]!.id);
  };
  createEffect(on([shown, fromIdx], () => queueMicrotask(older)));
  /** Shown once: from then on, a message that comes in slides in. */
  const [live, setLive] = createSignal(false);
  const settle = setTimeout(() => setLive(true), 600);
  onCleanup(() => clearTimeout(settle));

  // ---- the box
  const [draft, setDraft] = createSignal('');
  // Files to send with the reply: from the paperclip, or dropped on the chat. Over the limit
  // most servers take, it says so and doesn't send.
  const [files, setFiles] = createSignal<FileInfo[]>([]);
  const addFiles = (fs: FileInfo[]) => {
    const fresh = fs.filter((f) => !files().some((x) => x.path === f.path));
    if (fresh.length) setFiles([...files(), ...fresh]);
    box?.focus();
  };
  const filesBytes = () => files().reduce((n, f) => n + f.size, 0);
  const tooLarge = () => filesBytes() > GMAIL_LIMIT;
  // Pictures pasted into the box (a screenshot, a picture copied from a page): in the reply under
  // its text, as the compose window puts a pasted one in the message (not attached).
  const [pics, setPics] = createSignal<{ src: string; width: number; height: number }[]>([]);
  const onPaste = (e: ClipboardEvent) => {
    const found = pastedPictures(e.clipboardData);
    if (!found.length) return;
    e.preventDefault();
    for (const f of found) {
      scalePicture(f, { max: 1600, budget: 900_000, showMax: 480 }).then(
        (p) => setPics((cur) => [...cur, p]),
        () => showToast({ kind: 'error', text: t('pictures.unreadable') }),
      );
    }
  };
  // Held from the first thing written to the box until it's empty again (sent, or cleared).
  createEffect(
    on(
      () => !!draft().trim() || files().length > 0 || pics().length > 0,
      (writing) => setHeld(writing ? (untrack(newest)?.id ?? null) : null),
    ),
  );
  const canSend = () => (!!draft().trim() || files().length > 0 || pics().length > 0) && !tooLarge() && !busy();
  const [dropping, setDropping] = createSignal(false);
  // The emoji picker, over the box: a pick goes in where the cursor was; a click outside or Esc
  // closes it, back in the box.
  const [emojiOpen, setEmojiOpen] = createSignal(false);
  let emojiEl: HTMLDivElement | undefined;
  const closeEmoji = () => {
    setEmojiOpen(false);
    box.focus();
  };
  createEffect(() => {
    if (!emojiOpen()) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!emojiEl?.contains(t) && !t.closest?.('.chat-emoji')) setEmojiOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeEmoji();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    });
  });
  const insertEmoji = (e: string) => {
    box.setRangeText(e, box.selectionStart, box.selectionEnd, 'end');
    setDraft(box.value);
    closeEmoji();
  };

  // ---- reactions (#131): React on a bubble's menu, a row of emoji over it (the picker for more)
  const [reacting, setReacting] = createSignal<{ m: MessageSummary; x: number; top: number; bottom: number; right: boolean; more: boolean } | null>(null);
  let reactEl: HTMLDivElement | undefined;
  createEffect(() => {
    if (!reacting()) return;
    const onDown = (e: MouseEvent) => {
      if (!reactEl?.contains(e.target as Node)) setReacting(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setReacting(null);
      }
    };
    const onMove = () => setReacting(null);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    scrollEl.addEventListener('scroll', onMove);
    onCleanup(() => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      scrollEl.removeEventListener('scroll', onMove);
    });
  });
  /** React is offered where Gmail says reactions belong: not on a message to more than 20. */
  const canReact = (m: MessageSummary) => !m.sending && !m.sendFailed && (m.to?.length ?? 0) < 20;
  function openReact(m: MessageSummary, bubble: HTMLElement) {
    const r = bubble.getBoundingClientRect();
    const right = mine(m);
    setReacting({ m, x: right ? window.innerWidth - r.right : r.left, top: r.top, bottom: r.bottom, right, more: false });
  }
  /** Where the row (or the picker) goes: over the bubble, else under it, inside the window. */
  const reactTop = (r: { top: number; bottom: number; more: boolean }) => {
    const h = r.more ? 400 : 44;
    const above = r.top - h - 6;
    const y = above >= 8 ? above : r.bottom + 6;
    return Math.max(8, Math.min(y, window.innerHeight - h - 8));
  };
  /** Send a reaction: a reply in Gmail's format, the bubble quoted over it as a reply to a chosen
   *  bubble has it (the core puts the emoji under it), with Undo as for any message. Its copy in
   *  Sent shows it on the bubble. */
  async function react(m: MessageSummary, emoji: string) {
    setReacting(null);
    try {
      const quote = quoteOf(ownText(shown().get(m.id)?.text ?? ''));
      const q = await sendReplyNow(m.id, people() > 1, quote ? `<blockquote style="${QUOTE_STYLE}">${quote}</blockquote>` : '', [], null, emoji);
      props.onSent();
      claim(q.id, null);
      offerUndo({ key: q.id, qid: q.id, sendAt: q.sendAt, on: m.id, real: null, react: true, undone: () => props.onSent(), away: () => {} });
    } catch (e) {
      showToast({ kind: 'error', text: errorMessage(e) });
    }
  }
  const [busy, setBusy] = createSignal(false);
  let box!: HTMLTextAreaElement;
  /** The box as tall as its text (up to about seven lines, then it scrolls). */
  const grow = () => {
    const top = scrollEl?.scrollTop;
    box.style.height = 'auto';
    const borders = box.offsetHeight - box.clientHeight;
    const want = box.scrollHeight + borders;
    box.style.height = `${Math.min(want, 160)}px`;
    box.style.overflowY = want > 160 ? 'auto' : 'hidden';
    // Measured at one line, the box made the chat over it taller for a moment, which moved the
    // chat's scroll up: it's put back (at the end while that's followed), else the chat was left
    // short of its end as lines were typed, and stopped following when a reply was sent (the
    // move taken for the user leaving the end).
    if (top == null) return;
    if (stick) toBottom();
    else scrollTo(top);
  };
  createEffect(on(draft, () => queueMicrotask(grow)));

  // Each line a paragraph, as Enter makes one in the compose window: the reply looks the same
  // wherever it's read (blank lines in between add nothing).
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = (text: string) =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join('');

  /** What a reply quotes: the bubble it answers, as shown (no pictures), not the whole message
   *  with the history quoted under it. Lines marked with ">" as a quote within it. */
  const quoteOf = (text: string) =>
    text
      .split(/\n\s*\n/)
      .map((p) => p.split('\n').filter((l) => l.trim() && !PICTURE.test(l.trim())))
      .filter((ls) => ls.length)
      .map((ls) => {
        const q = ls.every((l) => /^\s*>/.test(l));
        const body = ls.map((l) => esc((q ? l.replace(/^\s*>\s?/, '') : l).trim())).join('<br>');
        return q ? `<blockquote style="${QUOTE_STYLE}"><p>${body}</p></blockquote>` : `<p>${body}</p>`;
      })
      .join('');

  async function send() {
    const text = draft();
    const sending = files();
    const pasted = pics();
    const to = replyTo();
    const chosen = answered();
    if (!canSend() || !to) return;
    setBusy(true);
    const pictures = pasted.map((p) => `<p><img src="${p.src}" width="${p.width}" height="${p.height}"></p>`).join('');
    // A bubble chosen (Reply on it): what of it is answered goes over the answer, as a quote,
    // and nothing under it; so every mail program, and the chat on both sides, shows what it's
    // for. Else the bubble answered is quoted under it, as replies are.
    const body = chosen ? `<blockquote style="${QUOTE_STYLE}">${quoteOf(chosen.text)}</blockquote>${html(text)}${pictures}` : html(text) + pictures;
    const quote = chosen ? null : quoteOf(ownText(shown().get(to.id)?.text ?? '')) || undefined;
    const stand = addPending(to, body, sending);
    // The box is empty at once, as in any chat (queuing the reply can wait for the core a moment);
    // what was in it comes back should it not go, or with Undo (unless something else is in it now).
    setDraft('');
    setFiles([]);
    setPics([]);
    setAnswering(null);
    stick = true;
    const putBack = () => {
      dropPending(stand);
      if (draft().trim() || files().length || pics().length) return;
      setDraft(text);
      setFiles(sending);
      setPics(pasted);
      if (!answering()) setAnswering(chosen);
      // What it answered, as when it was written (not what has come in since).
      if (!chosen) setHeld(to.id);
    };
    const takeBack = () => {
      putBack();
      props.onSent();
      box?.focus();
    };
    // Undo at once, with the bubble (its stand-in's id as its key until it's queued).
    offerUndo({ key: stand, qid: null, sendAt: Date.now() + undoSeconds() * 1000, on: stand, real: null, react: false, undone: takeBack, away: reopen });
    try {
      const q = await sendReplyNow(to.id, people() > 1, body, sending, quote);
      // Taken back while it was being queued: canceled now, so it never goes.
      if (early.has(stand)) {
        void api.cancelSend(q.id).then(() => props.onSent(), (e) => showToast({ kind: 'error', text: errorMessage(e) }));
        return;
      }
      // The chat closed meanwhile: the toast offers Undo, as for one closed after it was queued.
      if (closed) return sendingToast(q.id, q.sendAt, reopen);
      props.onSent();
      // Its copy should be in long before this: if not, it shows as it comes, as any message.
      setTimeout(() => dropPending(stand), 15000);
      claim(q.id, (message) => {
        const f: Failed = {
          on: stand,
          message: message ?? t('composer.unknownError'),
          edit: () => {
            setFailed(failed().filter((x) => x !== f));
            void api.cancelSend(q.id).then(takeBack, (e) => showToast({ kind: 'error', text: errorMessage(e) }));
          },
        };
        setFailed([...failed(), f]);
      });
      queued(stand, q.id, q.sendAt);
    } catch (e) {
      forget(stand);
      if (early.has(stand)) return;
      putBack();
      showToast({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  /** A bubble's menu (its ⋯, or right-click): the chat's own items, then its message's actions,
   *  as a row's menu in the list has them. One for all the bubbles, with its pickers. */
  const bubbleMenu = useRowMenu();

  let chatEl!: HTMLDivElement;
  onMount(() => onCleanup(onFileDropOn(chatEl, setDropping, addFiles)));

  return (
    <div class="chat" classList={{ dropping: dropping() }} ref={chatEl} data-drop={t('composer.dropFiles')}>
      <div
        class="chat-scroll"
        ref={(el) => {
          scrollEl = el;
          props.ref?.(el);
          // (The pane changing height, as the box grows, keeps the newest in sight too.)
          ro.observe(el);
        }}
        tabIndex={-1}
        onScroll={onScroll}
      >
        <div
          class="chat-log"
          classList={{ live: live() }}
          ref={(el) => (inner = el)}
        >
          <div class="chat-before" classList={{ done: bubblesFrom() === 0 }} ref={(el) => (reserveEl = el)} style={{ height: `${reserve}px` }} aria-hidden="true" />
          {/* Each run by its first message, its bubbles by message: a bubble stays as runs come in
              above it or its run grows. */}
          <div class="chat-rows" ref={(el) => ro.observe(el)}>
            <For each={runKeys()}>
              {(key) => {
                const run = () => runById().get(key) ?? [];
                return (
                <>
                  <Show when={at(run()[0]!.id).day}>
                    {(label) => (
                      <div class="chat-day" role="separator">
                        <span>{label()}</span>
                      </div>
                    )}
                  </Show>
                  <div class="chat-run" classList={{ mine: mine(run()[0]!) }}>
                    <For each={run()}>
                      {(m) => (
                        <Bubble
                          m={m}
                          mine={mine(m)}
                          first={at(m.id).first}
                          last={at(m.id).last}
                          group={people() > 1}
                          shown={shown().get(m.id)}
                          pending={pending().find((p) => p.m.id === m.id)?.files}
                          where={whereOf(m)}
                          actions={{ ...props.actions(m), onReply: () => answer(m.id, shown().get(m.id)?.text ?? '') }}
                          onAct={holdPlace}
                          menu={bubbleMenu}
                          onReply={(text) => answer(m.id, text)}
                          cameIn={cameIn.has(m.id) && !replaced.has(m.id)}
                          reactions={reactionsOn().get(m.id) ?? []}
                          revealed={revealed().has(m.id)}
                          onReactions={(badge) => {
                            holdPlace(badge);
                            const next = new Set(revealed());
                            if (!next.delete(m.id)) next.add(m.id);
                            setRevealed(next);
                          }}
                          isMine={mine}
                          onReact={canReact(m) ? (bubble) => openReact(m, bubble) : undefined}
                          onText={(full) => setTexts(m.id, full)}
                          undo={((u) => (u ? () => undo(u) : undefined))(replyUndo(m.id))}
                          failed={failedOn(m.id)}
                          undoReact={((u) => (u ? () => undo(u) : undefined))(reactUndo(m.id))}
                        />
                      )}
                    </For>
                  </div>
                </>
                );
              }}
            </For>
          </div>
          {/* What isn't a bubble (a reaction), read all the same: its text, and its body fetched. */}
          <For each={props.messages.slice(fromIdx()).filter(hidden)}>{(m) => <Unseen m={m} onText={(full) => setTexts(m.id, full)} />}</For>
          {/* What the bubbles are compared with, older than them: read, not shown (nor marked read). */}
          <For each={comparedOnly()}>{(m) => <Unseen m={m} unseen onText={(full) => setTexts(m.id, full)} />}</For>
          {/* Older ones being read, not shown until they all are (nor marked read till then). */}
          <For each={props.messages.slice(fromIdx(), bubblesFrom()).filter((m) => !hidden(m))}>{(m) => <Unseen m={m} unseen onText={(full) => setTexts(m.id, full)} />}</For>
        </div>
      </div>
      {/* React: a row of emoji over the bubble, + for the picker. */}
      <Show when={reacting()}>
        {(r) => (
          <div
            class="chat-react-pop"
            ref={(el) => (reactEl = el)}
            role="dialog"
            aria-label={t('chat.react')}
            style={{ top: `${reactTop(r())}px`, [r().right ? 'right' : 'left']: `${r().x}px` }}
          >
            <Show
              when={r().more}
              fallback={
                <div class="chat-react-row">
                  <For each={QUICK_REACTIONS}>
                    {(e) => (
                      <button type="button" class="chat-react-pick" aria-label={e} onClick={() => void react(r().m, e)}>
                        {e}
                      </button>
                    )}
                  </For>
                  <button
                    type="button"
                    class="chat-react-pick chat-react-more"
                    title={t('chat.reactMore')}
                    aria-label={t('chat.reactMore')}
                    onClick={() => setReacting({ ...r(), more: true })}
                  >
                    <SmileIcon size={18} />
                  </button>
                </div>
              }
            >
              <EmojiPicker onPick={(e) => void react(r().m, e)} />
            </Show>
          </div>
        )}
      </Show>
      {/* The bubble (or the part of it) the reply answers, over the box, with × to answer the
          newest again. */}
      <Show when={answered()}>
        {(a) => (
          <div class="chat-files chat-answering" aria-label={t('chat.answering', { name: replyTo() ? (firstName(replyTo()!) ?? '') : '' })}>
            <span class="chat-answer">
              <span class="chat-answer-text">{a().text.replace(/\n\s*\n/g, '\n')}</span>
              <button type="button" class="addr-x" aria-label={t('chat.stopAnswering')} title={t('chat.stopAnswering')} onClick={() => setAnswering(null)}>
                <CloseIcon size={9} />
              </button>
            </span>
          </div>
        )}
      </Show>
      {/* The files going with the reply, over the box (their size; over the limit, said so). */}
      <Show when={files().length > 0 || pics().length > 0}>
        <div class="chat-files" aria-label={t('composer.attachments')}>
          <For each={pics()}>
            {(p) => (
              <span class="chat-pasted">
                <img src={p.src} alt="" />
                <button type="button" class="addr-x" aria-label={t('composer.remove')} title={t('composer.remove')} onClick={() => setPics(pics().filter((x) => x !== p))}>
                  <CloseIcon size={9} />
                </button>
              </span>
            )}
          </For>
          <For each={files()}>
            {(f) => (
              <span class="cmp-att" title={f.path}>
                <PaperclipIcon size={12} />
                <span class="cmp-att-name">{f.name}</span>
                <span class="cmp-att-size">{fmtSize(f.size)}</span>
                <button
                  type="button"
                  class="addr-x"
                  aria-label={t('composer.removeNamed', { name: f.name })}
                  title={t('composer.remove')}
                  onClick={() => setFiles(files().filter((x) => x.path !== f.path))}
                >
                  <CloseIcon size={9} />
                </button>
              </span>
            )}
          </For>
          <Show when={tooLarge()}>
            <span class="chat-too-large" role="alert">
              {t('composer.tooLarge', { size: fmtSize(filesBytes()) })}
            </span>
          </Show>
        </div>
      </Show>
      <form
        class="chat-box"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Show when={account()}>
          {(a) => (
            <span
              class="chat-me rail-letter"
              classList={{ 'has-logo': !!accountLogo(a().id) }}
              style={{ background: accountLogo(a().id) ? '#fff' : accountMark(a()).color }}
              role="img"
              aria-label={t('chat.from', { account: accountTitle(a()) })}
              title={t('chat.from', { account: accountTitle(a()) })}
            >
              <Show when={accountLogo(a().id)} fallback={accountMark(a()).letter}>
                {(src) => <img src={src()} alt="" draggable={false} />}
              </Show>
            </span>
          )}
        </Show>
        {/* The field: the text and, inside its border, the emoji button. */}
        <div class="chat-field">
          <textarea
            ref={box}
            rows={1}
            value={draft()}
            placeholder={replyTo() ? (people() > 1 && !answered() ? t('chat.replyAll') : t('chat.replyTo', { name: firstName(replyTo()!) ?? '' })) : ''}
            aria-label={t('chat.box')}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line. (Not while an input method is composing.)
              if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing) {
                e.preventDefault();
                void send();
              } else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !draft() && !files().length && !pics().length) {
                // The box empty (no text to undo): ⌘Z / Ctrl+Z takes back the latest send that can be.
                const u = undoable()[undoable().length - 1];
                if (u) {
                  e.preventDefault();
                  undo(u);
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                // First the bubble being answered goes; then the box is left.
                if (answered()) setAnswering(null);
                else scrollEl.focus({ preventScroll: true });
              }
            }}
          />
          <button
            type="button"
            class="chat-emoji-btn chat-attach-btn"
            title={t('composer.toolbar.attach')}
            aria-label={t('composer.toolbar.attach')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void pickFiles().then(addFiles)}
          >
            <PaperclipIcon size={17} />
          </button>
          <span class="chat-emoji">
            <button
              type="button"
              class="chat-emoji-btn"
              classList={{ on: emojiOpen() }}
              title={t('composer.toolbar.emoji')}
              aria-label={t('composer.toolbar.emoji')}
              aria-haspopup="dialog"
              aria-expanded={emojiOpen()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (emojiOpen() ? closeEmoji() : setEmojiOpen(true))}
            >
              <SmileIcon size={18} />
            </button>
            <Show when={emojiOpen()}>
              <EmojiPicker ref={(el) => (emojiEl = el)} onPick={insertEmoji} />
            </Show>
          </span>
        </div>
        <button class="chat-send" type="submit" disabled={!canSend()} title={t('chat.send')} aria-label={t('chat.send')}>
          <ArrowUpIcon size={16} />
        </button>
      </form>
      {bubbleMenu.pickers()}
      <PictureView />
    </div>
  );
}
