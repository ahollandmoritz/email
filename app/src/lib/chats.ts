// The conversations shown as chats (#131), for Chats: its button and badge, the accounts in its
// sidebar and its list. A chat is marked with a keyword on one of its messages (`Core::set_chat`),
// so every device has it; where the server keeps no keywords, it's remembered on this computer.
// Being one doesn't take a conversation out of its folders: Chats only finds them.

import { createEffect, createRoot, createSignal, on } from 'solid-js';
import { api, events, type ThreadSummary } from '../api';
import { accounts, folderById } from '../state';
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
/** The chats with a message not read yet (of one account, or all). */
export const unreadChats = (accountId: number | null = null) =>
  chats().filter((t) => t.unread && (accountId == null || chatAccount(t) === accountId)).length;

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
const reload = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    api.listChats(null, chatThreads(), 0, CHATS_MAX).then((r) => setChats(r.threads), () => {});
  }, 150);
};
/** Kept up to date from now on: as mail comes, goes or is read, and chats are marked. */
export function watchChats(): void {
  if (started) return;
  started = true;
  createRoot(() => {
    createEffect(on([chatThreads, () => accounts()?.length], reload));
  });
  void events.onMessagesChanged(reload);
  void events.onFoldersChanged(reload);
}
