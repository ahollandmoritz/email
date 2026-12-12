import { createMemo, createSignal, For, Show } from 'solid-js';
import type { ThreadSummary } from '../api';
import { t } from '../locales';
import { chatAccount, chats } from '../lib/chats';
import { smartDate } from '../lib/format';
import { chatsAccount, selectedThreadId, selectThread } from '../state';
import { Avatar } from './Avatar';
import { selectedRowVars } from './MessageList';

// Chats (#131): every conversation shown as a chat, from every account (or the one picked in the
// sidebar), the newest first, in place of the folder's list. A chat is a conversation: several
// with the same people are told apart by their subjects. They stay in their folders too.

/** A subject without its "Re:", "Fwd:" (and other languages'), which every reply adds. */
export const bareSubject = (s: string) => s.replace(/^\s*(?:(?:re|fw|fwd|aw|sv|vs|antw|wg|tr)\s*(?:\[\d+\])?\s*:\s*)+/i, '').trim();

export function ChatList(props: { onOpen: () => void }) {
  const shown = createMemo(() => {
    const a = chatsAccount();
    return a == null ? chats() : chats().filter((c) => chatAccount(c) === a);
  });
  let el!: HTMLDivElement;
  const [focused, setFocused] = createSignal(false);
  const rowOf = (id: number) => el?.querySelector<HTMLElement>(`.chat-list-row[data-tid="${id}"]`);
  const pick = (c: ThreadSummary) => {
    selectThread(c);
    rowOf(c.id)?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const list = shown();
    const at = list.findIndex((c) => c.id === selectedThreadId());
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = list[Math.max(0, Math.min(list.length - 1, at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) pick(next);
    } else if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      props.onOpen();
    }
  };
  return (
    <div
      class="chat-list"
      ref={el}
      tabIndex={0}
      role="listbox"
      aria-label={t('chat.chats')}
      onKeyDown={onKeyDown}
      onFocusIn={() => setFocused(true)}
      onFocusOut={(e) => setFocused(el.contains(e.relatedTarget as Node | null))}
    >
      <Show when={shown().length > 0} fallback={<p class="chat-list-empty">{t('chat.noChats')}</p>}>
        <For each={shown()}>
          {(c) => (
            <div
              class="chat-list-row"
              classList={{ selected: selectedThreadId() === c.id, unread: c.unread }}
              // The selected one's colors set here, as the message list's are (see `selectedRowVars`).
              style={selectedRowVars(selectedThreadId() === c.id, focused())}
              data-tid={c.id}
              role="option"
              aria-selected={selectedThreadId() === c.id}
              onClick={() => pick(c)}
              onDblClick={() => props.onOpen()}
            >
              <Avatar name={c.participants[0] ?? null} addr={c.fromAddr ?? ''} size={34} vouched={c.fromVouched} lazy />
              <div class="chat-list-text">
                <div class="chat-list-top">
                  <span class="chat-list-people">{c.participants.join(', ') || (c.fromAddr ?? '')}</span>
                  <span class="chat-list-date">{smartDate(c.date)}</span>
                </div>
                <div class="chat-list-subject">{bareSubject(c.subject) || t('common.noSubject')}</div>
                <div class="chat-list-bottom">
                  <span class="chat-list-snippet">{c.snippet ?? ''}</span>
                  <span class="chat-list-dot" aria-hidden="true" />
                </div>
              </div>
            </div>
          )}
        </For>
      </Show>
    </div>
  );
}
