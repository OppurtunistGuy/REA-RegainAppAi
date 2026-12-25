const rad = (d) => (d * Math.PI) / 180;

/** Straight-line distance in km between two {lat, lon} points. */
export function km(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Rough road distance. */
export const roadKm = (a, b) => km(a, b) * 1.3;
