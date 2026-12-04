// `npm run tauri …`: the Tauri CLI, with the dev icons added to `dev` (tauri-args.js).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tauriArgs } from './tauri-args.js';

const bin = fileURLToPath(new URL('../node_modules/.bin/tauri', import.meta.url));
const r = spawnSync(bin, tauriArgs(process.argv.slice(2)), { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
