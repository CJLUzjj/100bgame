export const TOTAL = 100_000_000_000;
export const TOTAL_BIG = BigInt(TOTAL);
export const HISTORICAL_BONUS = 99;
export const PRESENT_MONTH = 2026 * 12 + 10;
export const CHIANG_ID = 88202537867;

export const HISTORICAL_CATEGORIES = [
  '科学家',
  '哲学家',
  '国家或政府首脑',
  '将领',
  '大臣',
  '宗教人物',
  '其他历史名人',
];

export const CHIANG_ROLES: [number, string][] = [
  [1906, '学生'],
  [1911, '军人'],
  [1924, '军校校长'],
  [1926, '统帅'],
  [1928, '国民政府主席'],
  [1937, '统帅'],
  [1943, '国民政府主席'],
  [1948, '总统'],
];

export const WU_ZETIAN_ROLES: [number, string][] = [
  [637, '才人'],
  [649, '尼姑'],
  [652, '昭仪'],
  [655, '皇后'],
  [684, '皇太后'],
  [690, '皇帝'],
];

export const number = (n: number): string => n.toLocaleString('zh-CN');

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export const tokens = (value: string): string[] => value.split('/');

export const calendar = (year: number): string =>
  year < 1 ? `公元前${1 - year}年` : `公元${year}年`;

export const randomFor = (id: number, salt = 0): (() => number) => {
  const mix = (seed: number): number => {
    let x = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return x ^ (x >>> 15);
  };
  const high = Math.floor(id / 4294967296);
  let a = mix((id | 0) ^ salt);
  let b = mix(high ^ salt ^ 0x85ebca6b);
  let c = mix((id | 0) ^ 0x9e3779b9);
  let d = mix(high ^ 0x6d2b79f5);
  return () => {
    const value = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + value) | 0;
    return (value >>> 0) / 4294967296;
  };
};

export const pick = <T>(items: readonly T[], rng: () => number): T =>
  items[Math.floor(rng() * items.length)]!;

export function weighted<T>(items: readonly (readonly [number, T])[], rng: () => number): T {
  let value = rng() * items.reduce((sum, item) => sum + item[0], 0);
  for (const [weight, item] of items) {
    if ((value -= weight) < 0) return item;
  }
  return items.at(-1)![1];
}
