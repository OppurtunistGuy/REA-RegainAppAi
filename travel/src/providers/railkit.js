import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dmy } from '../dates.js';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const TIMEOUT = 25000;

function sdkCaller(key) {
  let child;
  let seq = 0;
  const pending = new Map();
  const start = () => {
    const proc = fork(path('./railkit-worker.js'), [], {
      env: {},
      execArgv: ['--permission', '--disable-warning=ExperimentalWarning',
        ...['./railkit-worker.js', '../../package.json', '../../node_modules/railkit'].map((p) => `--allow-fs-read=${path(p)}`)],
    });
    proc.on('message', ({ id, result }) => { pending.get(id)?.resolve(result); });
    const lost = () => {
      if (child !== proc) return;
      child = undefined;
      for (const p of pending.values()) p.reject(new Error('Train data worker stopped. Did you run npm install?'));
    };
    proc.on('exit', lost);
    proc.on('error', lost);
    proc.unref();
    proc.channel?.unref();
    proc.send({ key });
    return proc;
  };
  return (call, ...args) => {
    child ??= start();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Train data request timed out')), TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      child.send({ id, call, args }, (e) => e && reject(e));
    }).finally(() => { clearTimeout(pending.get(id)?.timer); pending.delete(id); });
  };
}

const unwrap = (r) => {
  if (!r?.success) throw new Error(r?.error || 'Train data request failed');
  return r.data;
};

const parseDuration = (s) => { const m = /(\d+):(\d+)/.exec(s ?? ''); return m ? +m[1] * 60 + +m[2] : null; };

/** How many seats are left, when the text says so ("AVAILABLE-0042"). */
export const seatsLeft = (text) => { const m = /^\s*(?:AVAILABLE|AVL|CURR_AVBL)\D*(\d+)/i.exec(text ?? ''); return m ? +m[1] : null; };

export function parseTrains(data) {
  return (data ?? []).map((t) => ({
    number: String(t.train_no), name: t.train_name, from: t.from_stn_code, to: t.to_stn_code,
    fromName: t.from_stn_name, toName: t.to_stn_name,
    dep: t.from_time, arr: t.to_time, minutes: parseDuration(t.travel_time), km: Number(t.distance) || null,
  })).filter((t) => t.minutes && /^\d{1,2}:\d{2}$/.test(t.dep));
}

const SEAT = { AVAILABLE: 'confirmed', RAC: 'rac', WAITLIST: 'waitlist' };
export function parseSeats(data, pax) {
  return (data?.availability ?? []).map((a) => {
    const text = a.availabilityText || a.rawStatus || a.status;
    const left = seatsLeft(a.rawStatus) ?? seatsLeft(text);
    let seat = SEAT[a.status] ?? 'unknown';
    if (seat === 'confirmed' && left !== null && left < pax) seat = 'waitlist'; // not enough for everyone
    const short = seat === 'waitlist' && a.status === 'AVAILABLE';
    return {
      code: a.travelClass, quota: data.quota ?? 'GN', seat, text: short ? `Only ${left} left` : text, left,
      fare: a.totalFare > 0 ? a.totalFare : null, fareKind: a.totalFare > 0 ? 'live' : 'none',
      chance: seat === 'waitlist' && !short && Number.isFinite(a.predictionPercentage) ? a.predictionPercentage : null,
    };
  });
}

export function railkit(key, call = sdkCaller(key)) {
  return {
    trains: async (from, to, date) => parseTrains(unwrap(await call('trains', from, to, dmy(date)))),
    seats: async (train, from, to, date, quota, pax) => parseSeats(unwrap(await call('seats', train, from, to, dmy(date), quota)), pax),
  };
}
