// ETRS89 / UTM 31N (EPSG:25831) <-> geographic, Krüger series to n^4 (sub-millimetre inside the zone).
const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const E0 = 500000;
const LON0 = (3 * Math.PI) / 180;
const n = F / (2 - F);
const AA = (A / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const E1 = Math.sqrt(F * (2 - F));

const alpha = [
  n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3 + (41 / 180) * n ** 4,
  (13 / 48) * n ** 2 - (3 / 5) * n ** 3 + (557 / 1440) * n ** 4,
  (61 / 240) * n ** 3 - (103 / 140) * n ** 4,
  (49561 / 161280) * n ** 4,
];
const beta = [
  n / 2 - (2 / 3) * n ** 2 + (37 / 96) * n ** 3 - (1 / 360) * n ** 4,
  (1 / 48) * n ** 2 + (1 / 15) * n ** 3 - (437 / 1440) * n ** 4,
  (17 / 480) * n ** 3 - (37 / 840) * n ** 4,
  (4397 / 161280) * n ** 4,
];

export function toEN(lat: number, lon: number): [e: number, n: number] {
  const phi = (lat * Math.PI) / 180;
  const dl = (lon * Math.PI) / 180 - LON0;
  const s = Math.sin(phi);
  const t = Math.sinh(Math.atanh(s) - E1 * Math.atanh(E1 * s));
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.hypot(1, t));
  let x = xi;
  let y = eta;
  alpha.forEach((a, i) => {
    const k = 2 * (i + 1);
    x += a * Math.sin(k * xi) * Math.cosh(k * eta);
    y += a * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  return [E0 + K0 * AA * y, K0 * AA * x];
}

export function toLatLon(e: number, north: number): [lat: number, lon: number] {
  const xi = north / (K0 * AA);
  const eta = (e - E0) / (K0 * AA);
  let x = xi;
  let y = eta;
  beta.forEach((b, i) => {
    const k = 2 * (i + 1);
    x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    y -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  const chi = Math.asin(Math.sin(x) / Math.cosh(y));
  // Conformal to geodetic latitude by fixed point: converges by e^2 per step.
  const q = Math.atanh(Math.sin(chi));
  let phi = chi;
  for (let i = 0; i < 8; i++) phi = Math.asin(Math.tanh(q + E1 * Math.atanh(E1 * Math.sin(phi))));
  return [(phi * 180) / Math.PI, ((LON0 + Math.atan2(Math.sinh(y), Math.cos(x))) * 180) / Math.PI];
}
