// The arguments `npm run tauri …` gives the Tauri CLI (see tauri.js): `dev` also merges
// src-tauri/tauri.dev.conf.json, which swaps in the purple icons (src-tauri/icons-dev) so a dev
// build can't be mistaken for the installed app in the Dock, taskbar or window switcher.
import { fileURLToPath } from 'node:url';

export const devConfig = fileURLToPath(new URL('../src-tauri/tauri.dev.conf.json', import.meta.url));

export function tauriArgs(args) {
  if (args[0] !== 'dev') return args;
  // First, so a `--config` of the caller's (a different identifier, say) is merged over it.
  return [args[0], '--config', devConfig, ...args.slice(1)];
}
