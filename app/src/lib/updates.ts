import { createSignal } from 'solid-js';
import { api, events, type UpdateStatus } from '../api';
import { localSetting, onUnlessOff } from './settings';

// Updates (app/src-tauri/src/updater.rs): a copy installed from the GitHub releases asks for a
// newer version at start and every few hours (unless turned off in Settings), downloads it in
// the background, and offers Restart to update. A copy built on this computer doesn't update
// itself (`supported` false). Each window (the main one, Settings') keeps the status, and the
// backend tells them all when it changes (`update-status`): a check from Settings shows Restart
// in the sidebar, and one from the main window shows in Settings.

const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

const [status, setStatus] = createSignal<UpdateStatus | null>(null);
export { status as updateStatus };

export const [autoUpdates, setAutoUpdates] = localSetting('updates.auto', onUnlessOff, {
  tell: (on) => {
    if (on) void checkForUpdate();
  },
});

/** Ask now (Settings' Check now, and the timer); the status after. */
export async function checkForUpdate(): Promise<void> {
  if (status()?.supported === false) return;
  setStatus((s) => (s ? { ...s, checking: true } : s));
  try {
    setStatus(await api.checkForUpdate());
  } catch {
    setStatus(await api.updateStatus().catch(() => null));
  }
}

/** Install the downloaded version and start it; a message when it can't. */
export async function restartToUpdate(): Promise<void> {
  await api.installUpdate();
}

let watching: Promise<UpdateStatus | null> | null = null;
/** Any window, once: this copy's status now, and whenever it changes. */
export function watchUpdateStatus(): Promise<UpdateStatus | null> {
  watching ??= (async () => {
    void events.onUpdateStatus(setStatus).catch(() => {});
    const s = await api.updateStatus().catch(() => null);
    if (s) setStatus(s);
    return s;
  })();
  return watching;
}

let started = false;
/** The main window, once: learn whether this copy updates itself, then look now and then. */
export function startUpdateChecks(): void {
  if (started) return;
  started = true;
  void watchUpdateStatus()
    .then((s) => {
      if (!s) return;
      if (!s.supported) return;
      const tick = () => {
        if (autoUpdates()) void checkForUpdate();
      };
      setTimeout(tick, FIRST_CHECK_MS);
      setInterval(tick, EVERY_MS);
    });
}
