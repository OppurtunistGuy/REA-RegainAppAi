import { timetable as builtIn } from './places.js';

/** Every direct train from one of `froms` to one of `tos`, with each usable pair of stations. */
export function directTrains(froms, tos, table = builtIn) {
  const a = new Set(froms);
  const b = new Set(tos);
  const found = [];
  for (const [number, name, type, classes, stops] of table) {
    const combos = [];
    stops.forEach(([from, , dep, km0], i) => {
      if (!a.has(from)) return;
      for (let j = i + 1; j < stops.length; j++) {
        const [to, arr, , km1] = stops[j];
        if (b.has(to) && to !== from) combos.push({ from, to, dep, minutes: arr - dep, km: km1 - km0 });
      }
    });
    if (combos.length) found.push({ number, name, type, classes, combos });
  }
  return found;
}
