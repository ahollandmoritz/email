import { createResource, createSignal, For, Show } from 'solid-js';
import { api, errorMessage } from '../api';
import { t } from '../locales';
import { platform } from '../lib/platform';
import { pictureLevel, setPictureLevel, type PictureLevel } from '../lib/senderIcons';
import { setTheme, theme, THEMES } from '../lib/theme';

// Controls Settings shares with the setup questions (Onboarding.tsx): a choice asked there is
// the same control, changing the same setting, as on its Settings page.

/** A checkbox with a line under it saying what it means. */
export function Choice(props: { checked: boolean; onChange: (on: boolean) => void; label: string; note: string }) {
  return (
    <label class="st-level">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <span>
        {props.label}
        <span class="st-level-note">{props.note}</span>
      </span>
    </label>
  );
}

/** A theme in miniature: its sidebar, its page, and a line in its accent. */
function ThemeSwatch(props: { colors: [string, string, string] }) {
  return (
    <span class="st-tp" style={{ background: props.colors[1] }}>
      <span class="st-tp-side" style={{ background: props.colors[0] }} />
      <span class="st-tp-sel" style={{ background: props.colors[2] }} />
    </span>
  );
}

/** Settings › General › Theme: each theme in miniature, the one chosen marked. */
export function ThemePicker() {
  return (
    <div class="st-themes" role="radiogroup" aria-label={t('settings.general.theme')}>
      <For each={THEMES}>
        {(th) => (
          <button
            type="button"
            role="radio"
            class="st-theme"
            classList={{ on: theme() === th.id }}
            aria-checked={theme() === th.id}
            onClick={() => setTheme(th.id)}
          >
            <span class="st-theme-preview" classList={{ split: !!th.darkSwatch }} aria-hidden="true">
              <ThemeSwatch colors={th.swatch} />
              <Show when={th.darkSwatch}>{(d) => <ThemeSwatch colors={d()} />}</Show>
            </span>
            <span class="st-theme-label">{th.label}</span>
          </button>
        )}
      </For>
    </div>
  );
}

/** Settings › General › Sender pictures: each level, and what it looks up. */
const PICTURE_LEVELS: { id: PictureLevel; label: string; note: string }[] = [
  { id: 'off', label: t('settings.general.pictures.off.label'), note: t('settings.general.pictures.off.note') },
  { id: 'contacts', label: t('settings.general.pictures.contacts.label'), note: t('settings.general.pictures.contacts.note') },
  { id: 'known', label: t('settings.general.pictures.known.label'), note: t('settings.general.pictures.known.note') },
  { id: 'all', label: t('settings.general.pictures.all.label'), note: t('settings.general.pictures.all.note') },
];

/** How far sender pictures are looked up: each level contacts more senders' websites. View
 *  options switches between Off and the level chosen here. */
export function PictureLevels() {
  return (
    <div class="st-levels" role="radiogroup" aria-label={t('settings.general.senderPictures')}>
      <For each={PICTURE_LEVELS}>
        {(l) => (
          <label class="st-level">
            <input type="radio" name="picture-level" checked={pictureLevel() === l.id} onChange={() => setPictureLevel(l.id)} />
            <span>
              {l.label}
              <span class="st-level-note">{l.note}</span>
            </span>
          </label>
        )}
      </For>
    </div>
  );
}

/** Opening Email at login: asked of the system each time it's shown, so it shows what's really
 *  set. Why it couldn't be changed shows under it. */
export function StartAtLogin() {
  const [atLogin, { mutate: setAtLogin }] = createResource(() => api.startAtLogin().catch(() => false));
  const [msg, setMsg] = createSignal<string | null>(null);
  const change = async (on: boolean) => {
    setMsg(null);
    setAtLogin(on);
    try {
      await api.setStartAtLogin(on);
    } catch (e) {
      setAtLogin(!on);
      setMsg(errorMessage(e));
    }
  };
  return (
    <div class="st-stack">
      <Choice
        checked={!!atLogin()}
        onChange={(on) => void change(on)}
        label={t('settings.general.openAtLogin')}
        note={platform === 'macos' ? t('settings.general.atLoginDock') : t('settings.general.atLoginOpen')}
      />
      <Show when={msg()}>
        <span class="st-status error">{msg()}</span>
      </Show>
    </div>
  );
}

/** Whether Email opens email links (mailto:), and the button that makes it the one that does
 *  (or where to set it, where the app can't). Why it couldn't shows under it. */
export function DefaultMailApp() {
  const [status, { refetch }] = createResource(() => api.defaultMailStatus().catch(() => null));
  const [msg, setMsg] = createSignal<string | null>(null);
  const make = async () => {
    setMsg(null);
    try {
      await api.makeDefaultMail();
    } catch (e) {
      setMsg(errorMessage(e));
    }
    await refetch();
  };
  return (
    <div class="st-stack">
      <div class="st-default-mail">
        <Show when={status()} fallback={<span class="st-muted">…</span>}>
          {(s) => (
            <Show when={s().supported} fallback={<span class="st-muted">{t('settings.general.inSystemSettings')}</span>}>
              <Show
                when={s().isDefault}
                fallback={
                  <>
                    <span class="st-muted">{t('settings.general.notDefault')}</span>
                    <button class="btn secondary st-field-action" onClick={() => void make()}>
                      {t('settings.general.makeDefault')}
                    </button>
                  </>
                }
              >
                <span>{t('settings.general.isDefault')}</span>
              </Show>
            </Show>
          )}
        </Show>
      </div>
      <Show when={msg()}>
        <span class="st-status error">{msg()}</span>
      </Show>
    </div>
  );
}
