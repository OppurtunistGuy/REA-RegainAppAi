// Rough numbers used only where no live price exists. The UI always labels them as estimates.
const RAIL = { // [fixed, per km, minimum] in rupees
  '2S': [30, 0.3, 60], SL: [100, 0.43, 150], '3E': [230, 1.1, 480], '3A': [250, 1.2, 505],
  '2A': [350, 1.72, 710], '1A': [500, 2.9, 1180], CC: [100, 1.25, 265], EC: [250, 2.6, 550],
};
const PREMIUM = new Set(['Raj', 'Drnt', 'Shtb', 'JShtb']); // meals and higher base fares

export function railFare(cls, km, type) {
  const r = RAIL[cls];
  if (!r) return null;
  return Math.round((Math.max(r[2], r[0] + r[1] * km) * (PREMIUM.has(type) ? 1.4 : 1)) / 5) * 5;
}

export function bus(roadKm) {
  const low = Math.max(150, Math.round((roadKm * 1.3) / 10) * 10);
  return { low, high: Math.max(300, Math.round((roadKm * 2.6) / 10) * 10), minutes: Math.round((roadKm / 48) * 60) };
}

export const flightMinutes = (km) => Math.round(45 + km / 12);

/** Getting to or from a station by auto or cab. */
export function access(roadKm, pax) {
  if (roadKm < 1) return { cost: 0, minutes: 0 };
  return {
    cost: Math.round((Math.ceil(pax / 4) * (30 + 14 * roadKm)) / 10) * 10,
    minutes: Math.round(5 + (Math.min(roadKm, 15) / 22 + Math.max(0, roadKm - 15) / 45) * 60),
  };
}
// Waiting time to allow before departure and after arrival.
export const BUFFER = { train: 20, bus: 15, flight: 150 };
