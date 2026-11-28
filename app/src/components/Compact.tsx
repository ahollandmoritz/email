import { createSignal, onCleanup, Show } from 'solid-js';
import { api, errorMessage, type DiskUsage } from '../api';
import { fmtSize } from '../lib/format';
import { Modal } from './Modal';
import { showToast } from './Toast';

// Compacting Email's databases gives back the disk space deleted mail left (a removed account,
// stored attachments removed). Every write waits until it's done, minutes for a large mailbox,
// so it's never automatic: offered after those removals when it's worth it, and from Settings ›
// Accounts. It says how much comes back, and the window waits with it, saying so.

/** Offered after a removal when at least this much would come back. */
const WORTH_ASKING = 100 * 1024 * 1024;
/** Less than this isn't worth the wait (Settings doesn't offer it). */
export const WORTH_COMPACTING = 50 * 1024 * 1024;

const [request, setRequest] = createSignal<{ usage: DiskUsage; afterRemoval: boolean } | null>(null);
/** Bumped after each compacting, for figures shown elsewhere to be read again. */
const [compacted, setCompacted] = createSignal(0);
export { compacted };

/** Ask whether to compact now (Settings › Accounts › Compact…). */
export function askCompact(usage: DiskUsage): void {
  setRequest({ usage, afterRemoval: false });
}

/** After removing mail: offer to compact if it would give back enough to be worth the wait. */
export async function offerCompact(): Promise<void> {
  const usage = await api.diskUsage().catch(() => null);
  if (usage && usage.reclaimableBytes >= WORTH_ASKING) setRequest({ usage, afterRemoval: true });
}

/** Room enough on the disk for compacting (unknown counts as enough). */
export function roomToCompact(u: DiskUsage): boolean {
  return u.availableBytes == null || u.availableBytes >= u.neededBytes;
}

export function CompactHost() {
  return (
    <Show when={request()} keyed>
      {(r) => <CompactDialog usage={r.usage} afterRemoval={r.afterRemoval} onClose={() => setRequest(null)} />}
    </Show>
  );
}

const elapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function CompactDialog(props: { usage: DiskUsage; afterRemoval: boolean; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [secs, setSecs] = createSignal(0);
  const [err, setErr] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;
  onCleanup(() => clearInterval(timer));
  const u = props.usage;
  const room = roomToCompact(u);
  // Nothing closes it while compacting: Email can't be used until it's done anyway.
  const close = () => {
    if (!busy()) props.onClose();
  };
  const go = async () => {
    setErr(null);
    setBusy(true);
    const t0 = Date.now();
    setSecs(0);
    timer = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    try {
      const freed = await api.compactStorage();
      setCompacted((n) => n + 1);
      props.onClose();
      showToast({ kind: 'ok', text: freed > 0 ? `Gave back ${fmtSize(freed)} of disk space` : 'Compacted: there was no space to give back' });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      clearInterval(timer);
      setBusy(false);
    }
  };
  return (
    <Modal label="Reclaim disk space" role="alertdialog" class="compact-dialog" onClose={close} onBackdrop={false} focusCard>
      <div class="modal-head">
        <h2>Reclaim disk space?</h2>
      </div>
      <div class="acct-dialog-body">
        <p>
          {props.afterRemoval ? 'The removed mail’s space is free for new mail, but still on the disk. ' : ''}
          Compacting gives back about <strong>{fmtSize(u.reclaimableBytes)}</strong> (Email’s data now takes{' '}
          <span class="nowrap">{fmtSize(u.bytes)}</span>).
        </p>
        <p>
          <strong>Email can’t be used until it’s done,</strong> which can take{' '}
          {u.bytes > 2 * 1024 ** 3 ? 'several minutes' : 'a minute or so'} for this much data. Quitting meanwhile is
          safe: nothing is lost.
        </p>
        {/* What's happening, in one place: the hint, the progress, or why it can't. */}
        <div class="swap">
          <p class="st-muted" aria-hidden={busy() || !room}>
            {props.afterRemoval ? 'You can also do it later, in Settings › Accounts.' : ' '}
          </p>
          <p class="st-muted compact-progress" role="status" aria-hidden={!busy()}>
            <span class="spinner small" /> Compacting… {elapsed(secs())}
          </p>
          {/* (fixed for the dialog's life: never appears or goes while it's open) */}
          <Show when={!room}>
            <p class="st-acct-msg error">
              It needs about {fmtSize(u.neededBytes)} free on the disk on the way; there’s{' '}
              {fmtSize(u.availableBytes ?? 0)}.
            </p>
          </Show>
        </div>
        <Show when={err()}>
          <p class="st-acct-msg error">{err()}</p>
        </Show>
      </div>
      <div class="form-actions">
        <button class="btn secondary" disabled={busy()} onClick={close}>
          {props.afterRemoval ? 'Not now' : 'Cancel'}
        </button>
        <button class="btn primary swap" classList={{ busy: busy() }} disabled={busy() || !room} onClick={() => void go()}>
          <span aria-hidden={busy()}>Compact now</span>
          <span aria-hidden={!busy()}>
            <span class="spinner small on-accent" /> Compacting…
          </span>
        </button>
      </div>
    </Modal>
  );
}
