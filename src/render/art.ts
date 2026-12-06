import { randomFor } from '../../shared/gen/rng.js';

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export const motion: MediaQueryList =
  typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : ({ matches: false } as MediaQueryList);

export const TAU = Math.PI * 2;

export const hexRgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

export const mixHex = (a: string, b: string, t: number): string => {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return (
    '#' +
    x
      .map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0'))
      .join('')
  );
};

export const rgba = (h: string, a: number): string => {
  const [r, g, b] = hexRgb(h);
  return `rgba(${r},${g},${b},${a})`;
};

export function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  track: number,
): void {
  const chars = [...text];
  const widths = chars.map((c) => ctx.measureText(c).width);
  let px = x - (widths.reduce((a, b) => a + b, 0) + track * (chars.length - 1)) / 2;
  ctx.textAlign = 'left';
  chars.forEach((c, i) => {
    ctx.fillText(c, px, y);
    px += widths[i]! + track;
  });
}

export function paperTexture(strength: number): string {
  const c = document.createElement('canvas');
  c.width = c.height = 180;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(180, 180);
  const rng = randomFor(20261112, 0x5eed);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rng();
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v < 0.5 ? 70 : 255;
    img.data[i + 3] = Math.floor(rng() * 22 * strength);
  }
  ctx.putImageData(img, 0, 0);
  ctx.lineCap = 'round';
  for (let i = 0; i < 220; i++) {
    const x = rng() * 180;
    const y = rng() * 180;
    const a = rng() * TAU;
    const l = 3 + rng() * 9;
    ctx.strokeStyle =
      rng() < 0.5 ? `rgba(90,70,40,${0.1 * strength})` : `rgba(255,255,255,${0.3 * strength})`;
    ctx.lineWidth = 0.4 + rng() * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + Math.cos(a) * l * 0.5 + rng() * 2,
      y + Math.sin(a) * l * 0.5 + rng() * 2,
      x + Math.cos(a) * l,
      y + Math.sin(a) * l,
    );
    ctx.stroke();
  }
  return c.toDataURL();
}

export const mobileRender: boolean =
  typeof navigator !== 'undefined' && typeof matchMedia === 'function'
    ? matchMedia('(pointer:coarse)').matches ||
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    : false;

export const renderDpr = (): number =>
  Math.min(
    window.devicePixelRatio || 1,
    mobileRender ? 1.25 : 2,
    Math.sqrt((mobileRender ? 1100000 : 3500000) / Math.max(1, innerWidth * innerHeight)),
  );

export function cachePut<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  limit: number,
  dispose?: (old: V) => void,
): V {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const k = map.keys().next().value as K;
    const old = map.get(k)!;
    map.delete(k);
    if (dispose) dispose(old);
  }
  return value;
}

export function cacheGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  if (!map.has(key)) return undefined;
  const v = map.get(key)!;
  map.delete(key);
  map.set(key, v);
  return v;
}
