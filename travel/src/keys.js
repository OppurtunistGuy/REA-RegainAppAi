import { chmod, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { railkit } from './providers/railkit.js';
import { accountCheck } from './providers/serpapi.js';
import { addDays, todayInIndia } from './dates.js';

export const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));
export const NAMES = { rail: 'RAILKIT_API_KEY', air: 'SERPAPI_KEY' };
export const looksLikeKey = (k) => typeof k === 'string' && /^[\w.\-]{8,200}$/.test(k);

/** Sets keys in the .env file, leaving every other line alone. Only the owner can read the file. */
export async function saveKeys(keys, file = ENV_FILE) {
  let text = await readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
  for (const [kind, key] of Object.entries(keys)) {
    const line = `${NAMES[kind]}=${key}`;
    const old = new RegExp(`^${NAMES[kind]}=.*$`, 'm');
    text = old.test(text) ? text.replace(old, () => line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
  }
  await writeFile(file, text, { mode: 0o600 });
  await chmod(file, 0o600);
}

const refused = /api key|unauthori[sz]ed|signature|inactive/i;
/** 'ok', 'refused' (the service rejected it) or 'unchecked' (could not find out). Costs one RailKit call; free for SerpApi. */
export async function checkKey(kind, key) {
  try {
    if (kind === 'air') await accountCheck(key);
    else await railkit(key).trains('MMCT', 'NDLS', addDays(todayInIndia(), 7));
    return 'ok';
  } catch (e) { return refused.test(e.message) ? 'refused' : 'unchecked'; }
}
