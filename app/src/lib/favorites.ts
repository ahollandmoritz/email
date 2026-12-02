import { createSignal } from 'solid-js';
import { loadPref, savePref } from './format';
import { localSetting, onUnlessOff } from './settings';
import { accounts, foldersByAccount } from '../state';
import type { Folder } from '../types';

// Folders pinned above the accounts (right-click → Add to favorites), in the order they were
// added, remembered between runs. Kept by account address and folder path, not the folder's row
// id: ids are reused (an account removed and another added can get them), and a folder that
// comes back (an account added again) gets a new one. One that's gone isn't shown, and keeps its
// place should it come back.

const PREF = 'ui.favoriteFolders';

/** Favorites stay at the top of the sidebar and rail while the folders under them scroll
 *  (Settings › General › Appearance); on unless turned off. */
const PIN_PREF = 'ui.pinFavorites';
export const [pinFavorites, setPinFavorites] = localSetting(PIN_PREF, onUnlessOff);
const [keys, setKeys] = createSignal<string[]>(loadPref<unknown[]>(PREF, []).filter((k): k is string => typeof k === 'string'));

/** A folder's lasting name: its account's address and its path. */
function keyOf(f: Folder): string | null {
  const email = (accounts() ?? []).find((a) => a.id === f.accountId)?.email;
  return email ? `${email.toLowerCase()}\u0000${f.path.join('\u0001')}` : null;
}

export function isFavorite(f: Folder): boolean {
  const k = keyOf(f);
  return k != null && keys().includes(k);
}

export function toggleFavorite(f: Folder): void {
  const k = keyOf(f);
  if (k == null) return;
  setKeys((list) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]));
  savePref(PREF, keys());
}

/** The pinned folders that exist, in the order they were pinned. */
export function favoriteFolders(): Folder[] {
  const byKey = new Map<string, Folder>();
  for (const list of Object.values(foldersByAccount)) {
    for (const f of list) {
      const k = keyOf(f);
      if (k != null && f.selectable) byKey.set(k, f);
    }
  }
  return keys().flatMap((k) => byKey.get(k) ?? []);
}

/** Where a favorite is among those shown (-1 if it isn't one). */
export function favoriteIndex(f: Folder): number {
  const k = keyOf(f);
  return k == null ? -1 : favoriteFolders().findIndex((x) => keyOf(x) === k);
}

/** Move a favorite to place `to` among those shown (dragging it, Alt+↑/↓, Move up/down).
 *  Ones not shown (their folder gone for now) keep their places in the saved list. */
export function moveFavorite(f: Folder, to: number): void {
  const k = keyOf(f);
  if (k == null) return;
  const shown = favoriteFolders().flatMap((x) => keyOf(x) ?? []);
  const from = shown.indexOf(k);
  const dest = Math.max(0, Math.min(shown.length - 1, to));
  if (from < 0 || dest === from) return;
  const order = shown.filter((x) => x !== k);
  order.splice(dest, 0, k);
  const isShown = new Set(shown);
  let i = 0;
  setKeys((list) => list.map((x) => (isShown.has(x) ? order[i++]! : x)));
  savePref(PREF, keys());
}
