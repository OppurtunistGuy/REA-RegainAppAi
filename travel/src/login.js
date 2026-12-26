import { createHmac, timingSafeEqual } from 'node:crypto';

export const MIN_PASSWORD = 12;
const DAYS = 90;
const TRIES = 8;
const WINDOW = 15 * 60000;

const digest = (key, text) => createHmac('sha256', key).update(text).digest('base64url');
const same = (a, b) => timingSafeEqual(Buffer.from(digest('compare', a)), Buffer.from(digest('compare', b)));

/** One shared password. Signing in sets a cookie; changing the password signs everyone out. */
export function login(password, { secure }) {
  const failed = new Map(); // address -> times of recent wrong tries (kept per server instance)
  const token = (until) => `${until}.${digest(password, `session|${until}`)}`;
  return {
    signedIn(req) {
      const value = /(?:^|;\s*)travel=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
      const until = Number(value.split('.')[0]);
      return until > Date.now() && same(value, token(until));
    },
    /** 'ok', 'wrong' or 'wait' */
    attempt(given, address) {
      const recent = (failed.get(address) ?? []).filter((t) => t > Date.now() - WINDOW);
      if (recent.length >= TRIES) return 'wait';
      if (same(given, password)) { failed.delete(address); return 'ok'; }
      if (failed.size > 5000) failed.clear();
      failed.set(address, [...recent, Date.now()]);
      return 'wrong';
    },
    cookie: () => `travel=${token(Date.now() + DAYS * 86400000)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure ? '; Secure' : ''}`,
  };
}

export const page = (message = '', form = true) => `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Travel finder</title><link rel="stylesheet" href="/style.css"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-192.png"></head>
<body><main class="login"><h1>Travel finder</h1>${message ? `<p class="error" role="alert">${message}</p>` : ''}${form ? '<form method="post" action="/login"><div class="field"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus></div><button class="primary">Sign in</button></form>' : ''}</main></body></html>`;
