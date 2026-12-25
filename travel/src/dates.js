// All travel dates are Indian calendar dates in YYYY-MM-DD form.
export const DAY = 86400000;
export const BOOKING_WINDOW_DAYS = 60; // how early IRCTC opens reserved tickets

export const todayInIndia = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s ?? '')) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export const addDays = (s, n) => new Date(Date.parse(s) + n * DAY).toISOString().slice(0, 10);
export const dmy = (s, sep = '-') => s.split('-').reverse().join(sep);
export const clock = (min) => `${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
