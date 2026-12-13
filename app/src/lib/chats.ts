// The conversations shown as chats (#131), for Chats: its button and badge, the accounts in its
// sidebar and its list. A chat is marked with a keyword on one of its messages (`Core::set_chat`),
// so every device has it; where the server keeps no keywords, it's remembered on this computer.
// Being one doesn't take a conversation out of its folders: Chats only finds them.

import { createEffect, createMemo, createRoot, createSignal, on } from 'solid-js';
import { api, events, type ThreadSummary } from '../api';
import { accounts, chatsAccount, folderById, foldersByAccount, setChatsAccount } from '../state';
import { localSetting } from './settings';

/** The conversations shown as a chat on this computer only, by thread id (the newest 500):
 *  their server keeps no keywords (and, from before the keyword, any not opened since). */
const [chatThreads, setChatThreads] = localSetting<number[]>('chat.threads', (v) =>
  Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)).slice(-500) : [],
);
export const isLocalChat = (threadId: number) => chatThreads().includes(threadId);
export function setLocalChat(threadId: number, on: boolean): void {
  const rest = chatThreads().filter((x) => x !== threadId);
  if (!on && rest.length === chatThreads().length) return;
  setChatThreads(on ? [...rest, threadId].slice(-500) : rest);
}
/** A chat in this folder's account is marked on the server (it keeps keywords), else here. */
export const marksChats = (folderId: number) => {
  const f = folderById(folderId);
  return (accounts() ?? []).find((a) => a.id === f?.accountId)?.keywords !== false;
};

/** How many chats Chats lists at most. */
export const CHATS_MAX = 500;
/** Every chat, the newest first (each as its newest message's folder shows it). */
const [chats, setChats] = createSignal<ThreadSummary[]>([]);
export { chats };
/** The account a chat is in. */
export const chatAccount = (t: ThreadSummary) => folderById(t.folderId)?.accountId ?? null;
/** The accounts that have chats, in the accounts' order. */
export const accountsWithChats = () => (accounts() ?? []).filter((a) => chats().some((c) => chatAccount(c) === a.id));
/** Whether there's more than all chats to choose from: chats in more than one account. With
 *  one, the sidebar holds the chat list itself (`ChatList`'s `aside`), and the rail nothing. */
export const chatsToChoose = () => accountsWithChats().length > 1;
/** The chats with a message not read yet (of one account, or all). */
export const unreadChats = (accountId: number | null = null) =>
  chats().filter((t) => t.unread && (accountId == null || chatAccount(t) === accountId)).length;

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
// One at a time: a reload asked for while one runs waits for it, then runs once.
let loading = false;
let again = false;
const load = () => {
  if (loading) {
    again = true;
    return;
  }
  loading = true;
  api
    .listChats(null, chatThreads(), 0, CHATS_MAX)
    .then((r) => setChats(r.threads), () => {})
    .finally(() => {
      loading = false;
      if (again) {
        again = false;
        load();
      }
    });
};
const reload = () => {
  clearTimeout(timer);
  timer = setTimeout(load, 150);
};
/** Kept up to date from now on: as mail comes, goes or is read, and chats are marked. */
export function watchChats(): void {
  if (started) return;
  started = true;
  createRoot(() => {
    // Folders matter when one is added, removed or renamed, not at each "folders changed": sync
    // reports that on every pass, for its counts, and a reload each time keeps the list busy.
    const folders = createMemo(() =>
      Object.values(foldersByAccount)
        .flatMap((list) => list.map((f) => `${f.id}:${f.role}:${f.path.join('/')}`))
        .join(','),
    );
    createEffect(on([chatThreads, () => accounts()?.length, folders], reload));
    // The account chosen in Chats no longer has any (its last turned off, moved, deleted):
    // back to all of them. Else the list stays filtered to nothing, and with chats left in one
    // account only there's no account list on screen to undo it.
    createEffect(() => {
      const a = chatsAccount();
      if (a != null && !accountsWithChats().some((x) => x.id === a)) setChatsAccount(null);
    });
  });
  void events.onMessagesChanged(reload);
}
