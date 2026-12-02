import { createSignal, type Accessor } from 'solid-js';
import { loadPref, savePref } from './format';
import { broadcast, onBroadcast } from './windows';

// Settings: the choices the app keeps, read and changed through here so every window has the
// same (the main window, compose windows, and Settings should it get a window of its own).
//
// - `localSetting`: kept on this computer (localStorage). Saved where it's changed; every other
//   window follows from the storage event, which a page gets for another page's change.
// - `coreSetting`: kept and enforced by the core (its `settings` table). Changed through it;
//   the other windows are told and ask it again.
// - `tellChanged` / `onChanged`: lists the core keeps (accounts, signatures…). The window that
//   changed one fetches it again and tells the others, which fetch it too.

// ------------------------------------------------------------- on this computer

/** Turns what was saved (null when nothing was, or it wasn't JSON) into a value. */
export type Valid<T> = (raw: unknown) => T;
/** On unless turned off. */
export const onUnlessOff: Valid<boolean> = (raw) => raw !== false;
/** Off unless turned on. */
export const offUnlessOn: Valid<boolean> = (raw) => raw === true;
/** One of `values`, else the first. */
export const oneOf =
  <T extends string>(values: readonly T[]): Valid<T> =>
  (raw) =>
    values.includes(raw as T) ? (raw as T) : values[0]!;

const watchers = new Map<string, (raw: unknown) => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    const watch = e.key == null ? undefined : watchers.get(e.key);
    if (!watch) return;
    let raw: unknown = null;
    try {
      raw = e.newValue == null ? null : JSON.parse(e.newValue);
    } catch {
      /* not JSON: as if unset */
    }
    watch(raw);
  });
}

export interface LocalOptions<T> {
  /** In every window, whenever it changes (not at first): apply it to the page. */
  effect?: (v: T) => void;
  /** Only in the window it was changed in, after `effect`: tell the core, once. */
  tell?: (v: T) => void;
}

/** A choice kept on this computer under `key`, the same in every window. */
export function localSetting<T>(key: string, valid: Valid<T>, o: LocalOptions<T> = {}): readonly [Accessor<T>, (v: T) => void] {
  const [get, setSig] = createSignal<T>(valid(loadPref<unknown>(key, null)));
  watchers.set(key, (raw) => {
    const v = valid(raw);
    setSig(() => v);
    o.effect?.(v);
  });
  const set = (v: T) => {
    setSig(() => v);
    savePref(key, v);
    o.effect?.(v);
    o.tell?.(v);
  };
  return [get, set] as const;
}

// ------------------------------------------------------------- kept by the core

/** A choice the core keeps (`name` tells the windows which). Asked for once, the first time
 *  it's read; until the core answers it reads as `fallback`. */
export function coreSetting<T>(
  name: string,
  fallback: T,
  get: () => Promise<T>,
  set: (v: T) => Promise<void>,
): readonly [Accessor<T>, (v: T) => Promise<void>] {
  const [value, setValue] = createSignal<T>(fallback);
  let asked = false;
  const ask = () => void get().then((v) => setValue(() => v), () => {});
  onBroadcast('setting-changed', (p) => {
    if (p.name === name && asked) ask();
  });
  const read = (): T => {
    if (!asked) {
      asked = true;
      ask();
    }
    return value();
  };
  const write = async (v: T): Promise<void> => {
    asked = true;
    setValue(() => v);
    await set(v);
    broadcast('setting-changed', { name });
  };
  return [read, write] as const;
}

// ------------------------------------------------------------- lists the core keeps

/** What a window can be told changed (it then fetches it again). */
export type Shared = 'accounts' | 'logos' | 'signatures' | 'identities' | 'cards' | 'google';

/** This window changed `what` (and has fetched it again): the others fetch it too. */
export function tellChanged(what: Shared): void {
  broadcast('changed', { what });
}

/** Another window changed `what`. */
export function onChanged(what: Shared, cb: () => void): void {
  onBroadcast('changed', (p) => {
    if (p.what === what) cb();
  });
}
