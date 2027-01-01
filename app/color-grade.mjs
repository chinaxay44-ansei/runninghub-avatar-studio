// HSL controls: degrees for hue, percentage points for lightness/saturation.
// Interpolate between adjacent colour centres instead of hard hue cutoffs.
export const corrections = {
  red: { hue: 0, saturation: 0, lightness: 1 },
  orange: { hue: 0, saturation: 0, lightness: 1 },
  yellow: { hue: -1, saturation: -1, lightness: 3 },
};
const clamp = (x) => Math.max(0, Math.min(1, x));
const weight = (h, center) => clamp(1 - Math.abs(h - center) / 30);
export function gradeRGB(r, g, b) {
  const high = Math.max(r, g, b),
    low = Math.min(r, g, b),
    chroma = high - low;
  if (chroma === 0) return [r, g, b];
  let h =
    60 *
    (high === r
      ? (g - b) / chroma
      : high === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4);
  if (h < -30 || h >= 90) return [r, g, b];
  const l = (low + high) / 2;
  const s = chroma / (1 - Math.abs(2 * l - 1));
  // Do not lift compression noise in whites, neutral fabrics and deep shadows.
  const strength = clamp(chroma * 12);
  const red = weight(h, 0) * strength,
    orange = weight(h, 30) * strength,
    yellow = weight(h, 60) * strength;
  const delta = (key) =>
    corrections.red[key] * red +
    corrections.orange[key] * orange +
    corrections.yellow[key] * yellow;
  h += delta("hue");
  const L = clamp(l + delta("lightness") / 100);
  const S = clamp(s + delta("saturation") / 100);
  const a = S * Math.min(L, 1 - L);
  const channel = (n) => {
    const k = (n + h / 30 + 12) % 12;
    return L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

// A single RGB lattice for both the GPU and FFmpeg, red axis varies fastest.
export const edge = 65;
let table;
export function gradeTable() {
  if (table) return table;
  const n = edge - 1;
  const data = new Float32Array(edge ** 3 * 3);
  let i = 0;
  for (let b = 0; b <= n; b++)
    for (let g = 0; g <= n; g++)
      for (let r = 0; r <= n; r++) {
        const rgb = gradeRGB(r / n, g / n, b / n);
        data[i++] = rgb[0];
        data[i++] = rgb[1];
        data[i++] = rgb[2];
      }
  return (table = data);
}

export function exportLut() {
  const lut = gradeTable(),
    lines = ["LUT_3D_SIZE " + edge];
  for (let i = 0; i < lut.length; i += 3) {
    lines.push(
      lut[i].toFixed(7) +
        " " +
        lut[i + 1].toFixed(7) +
        " " +
        lut[i + 2].toFixed(7),
    );
  }
  return new TextEncoder().encode(lines.join("\n") + "\n");
}
