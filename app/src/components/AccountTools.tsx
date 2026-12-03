import { createResource, createSignal, Show, type JSX } from 'solid-js';
import { api, errorMessage } from '../api';
import { cancelExport, exportNow, startExport } from '../lib/exports';
import { fmtNum, fmtSize } from '../lib/format';
import { pickFolder } from '../lib/windows';
import { accounts, onAccountRemoved, accountName } from '../state';
import { CloseIcon } from './Icons';
import { showToast } from './Toast';
import { Modal } from './Modal';
import { offerCompact } from './Compact';

// Settings › Accounts: exporting an account's mail, and removing an account from this computer.

type Acct = { id: number; email: string };

/** The shared mailboxes opened through an account (they go when it does). */
const sharedThrough = (id: number) => (accounts() ?? []).filter((a) => a.sharedOf === id);
/** A shared mailbox (opened through another account's sign-in). */
const isShared = (id: number) => (accounts() ?? []).find((a) => a.id === id)?.sharedOf != null;

function Dialog(props: { title: string; onClose: () => void; children: JSX.Element }) {
  return (
    <Modal label={props.title} class="acct-dialog" onClose={props.onClose} focusCard>
      <div class="modal-head">
        <h2>{props.title}</h2>
        <button class="icon-btn" onClick={props.onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      {props.children}
    </Modal>
  );
}

/** Taking a shared mailbox out of the account list: its mail here goes, the server is untouched. */
export function StopSharedDialog(props: { account: Acct; onClose: () => void; onDone: () => void }) {
  const [err, setErr] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const stop = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.removeAccount(props.account.id);
      await onAccountRemoved(props.account.id);
      props.onDone();
      props.onClose();
      showToast({ kind: 'ok', text: `Stopped using ${props.account.email}` });
      void offerCompact();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  const close = () => {
    if (!busy()) props.onClose();
  };
  return (
    <Dialog title={`Stop using shared mailbox ${props.account.email}?`} onClose={close}>
      <div class="acct-dialog-body">
        <p>It leaves your accounts, and the copy of its mail Email keeps on this computer is deleted.</p>
        <p>
          <strong>Nothing changes on the server.</strong> The mailbox and your access to it stay as they are, and you can add
          it again from the account it's opened through (its Identity tab).
        </p>
        <Show when={err()}>
          <p class="st-acct-msg error">{err()}</p>
        </Show>
      </div>
      <div class="form-actions">
        <button class="btn secondary" disabled={busy()} onClick={close}>
          Cancel
        </button>
        <button class="btn danger" disabled={busy()} onClick={() => void stop()}>
          {busy() ? 'Stopping…' : 'Stop using'}
        </button>
      </div>
    </Dialog>
  );
}

/** What the export will do (download first?), then a folder to put it in. */
export function ExportDialog(props: { account: Acct; onClose: () => void }) {
  const [plan] = createResource(() => api.exportPlan(props.account.id));
  const [err, setErr] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const go = async () => {
    setErr(null);
    const dir = await pickFolder('Export to this folder');
    if (!dir) return;
    setBusy(true);
    try {
      await startExport(props.account.id, dir);
      props.onClose();
      showToast({ kind: 'ok', text: 'Exporting: its progress shows at the bottom of the sidebar.' });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Export ${accountName(props.account)}`} onClose={props.onClose}>
      <div class="acct-dialog-body">
        <Show when={plan()} fallback={<p class="st-muted">{plan.error ? errorMessage(plan.error) : 'Counting…'}</p>}>
          {(p) => (
            <>
              <p>
                Its {fmtNum(p().messages)} messages, as one mbox file per folder in a new folder. Apple Mail,
                Thunderbird and other mail apps import them.
              </p>
              <Show
                when={p().toDownload > 0}
                fallback={<p>Everything is on this computer already: nothing to download.</p>}
              >
                <p>
                  <strong>
                    {fmtNum(p().toDownload)} {p().toDownload === 1 ? 'message isn’t' : 'messages aren’t'} complete on this
                    computer
                  </strong>{' '}
                  (attachments left on the server): they’re downloaded for the export first, about{' '}
                  {fmtSize(p().downloadBytes)}. Nothing extra stays on this computer.
                </p>
              </Show>
              <p class="st-muted">
                It runs in the background, so you can keep using Email. Closing Email’s window while it runs asks
                whether to stop it (what’s written so far is kept, in a folder marked “incomplete”).
              </p>
            </>
          )}
        </Show>
        <Show when={err()}>
          <p class="st-acct-msg error">{err()}</p>
        </Show>
      </div>
      <div class="form-actions">
        <button class="btn secondary" onClick={props.onClose}>
          Cancel
        </button>
        <button class="btn primary" disabled={!plan() || busy() || !!exportNow()} onClick={() => void go()}>
          Choose folder and export…
        </button>
      </div>
    </Dialog>
  );
}

/** What removing takes away (and what it doesn't), with a way to export first. */
export function RemoveDialog(props: { account: Acct; onClose: () => void; onExport: () => void }) {
  const [plan] = createResource(() => api.exportPlan(props.account.id).catch(() => null));
  const [err, setErr] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const remove = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.removeAccount(props.account.id);
      await onAccountRemoved(props.account.id);
      props.onClose();
      showToast({ kind: 'ok', text: `Removed ${accountName(props.account)} from this computer` });
      // Its space is free inside Email's data: offer to give it back to the disk.
      void offerCompact();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  // Removing can't be stopped part-way: the dialog stays until it's done.
  const close = () => {
    if (!busy()) props.onClose();
  };
  return (
    <Dialog title={`Remove ${accountName(props.account)}?`} onClose={close}>
      <div class="acct-dialog-body">
        <p>
          Everything Email keeps for this account on this computer is deleted
          {plan() ? `: its ${fmtNum(plan()!.messages)} messages and their downloads` : ''}.
        </p>
        {/* They open through its sign-in, so they can't stay without it. */}
        <Show when={sharedThrough(props.account.id).length > 0}>
          <p>
            The shared {sharedThrough(props.account.id).length === 1 ? 'mailbox' : 'mailboxes'} opened through it{' '}
            {sharedThrough(props.account.id).length === 1 ? 'goes' : 'go'} too:{' '}
            {sharedThrough(props.account.id)
              .map((a) => a.email)
              .join(', ')}
            .
          </p>
        </Show>
        <p>
          <strong>Nothing changes on the server.</strong> Your mail stays there, and you can add the account again
          later.
        </p>
        {/* While removing, this line says what's happening; both share one place, so nothing moves. */}
        <div class="swap">
          <p class="st-muted" aria-hidden={busy()}>
            To keep a copy of its mail,{' '}
            <button class="link-btn" tabIndex={busy() ? -1 : 0} onClick={props.onExport}>
              export it
            </button>{' '}
            first.
          </p>
          <p class="st-muted" role="status" aria-hidden={!busy()}>
            {plan() ? `Deleting its ${fmtNum(plan()!.messages)} messages from this computer…` : 'Deleting its mail from this computer…'}
          </p>
        </div>
        <Show when={err()}>
          <p class="st-acct-msg error">{err()}</p>
        </Show>
      </div>
      <div class="form-actions">
        <button class="btn secondary" disabled={busy()} onClick={close}>
          Cancel
        </button>
        <button class="btn danger swap" classList={{ busy: busy() }} disabled={busy()} onClick={() => void remove()}>
          <span aria-hidden={busy()}>Remove account</span>
          <span aria-hidden={!busy()}>
            <span class="spinner small on-accent" /> Removing…
          </span>
        </button>
      </div>
    </Dialog>
  );
}

/** The account card's action row, at its foot: Export (or an export's progress) and Remove. */
export function AccountTools(props: { account: Acct }) {
  const [dialog, setDialog] = createSignal<'export' | 'remove' | null>(null);
  const mine = () => (exportNow()?.accountId === props.account.id ? exportNow() : null);
  return (
    <>
      <div class="st-acct-actions">
        <Show
          when={mine()}
          fallback={
            <button
              class="link-btn"
              disabled={!!exportNow()}
              title="Its mail as mbox files, for other apps or a backup"
              onClick={() => setDialog('export')}
            >
              Export…
            </button>
          }
        >
          {(s) => (
            <span class="st-acct-exporting">
              <span class="st-muted">Exporting · {s().total > 0 ? `${fmtNum(s().done)} / ${fmtNum(s().total)}` : 'starting…'}</span>
              <button class="link-btn" onClick={cancelExport}>
                Stop
              </button>
            </span>
          )}
        </Show>
        {/* A shared mailbox isn't an account of its own: it's stopped being used, not removed. */}
        <button class="link-btn danger-link" onClick={() => setDialog('remove')}>
          {isShared(props.account.id) ? 'Stop using…' : 'Remove account…'}
        </button>
      </div>
      <Show when={dialog() === 'export'}>
        <ExportDialog account={props.account} onClose={() => setDialog(null)} />
      </Show>
      <Show when={dialog() === 'remove'}>
        <Show
          when={isShared(props.account.id)}
          fallback={<RemoveDialog account={props.account} onClose={() => setDialog(null)} onExport={() => setDialog('export')} />}
        >
          <StopSharedDialog account={props.account} onClose={() => setDialog(null)} onDone={() => {}} />
        </Show>
      </Show>
    </>
  );
}
