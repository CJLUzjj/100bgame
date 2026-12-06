import type { LevelState, PersonSnapshot, TrophyComputedStats, TrophyState, TrophyTrack } from '../types';
import { ATTRIBUTES, loadPerson } from '../../shared/gen/generator.js';
import { packCards, packKind } from '../../shared/gen/packs.js';
import { dayKey, save } from './save';

export const TROPHY_GRADES: [string, string][] = [
  ['#f6f8fb', '#8d98ac'],
  ['#6aa8ff', '#1d4fc0'],
  ['#b98cff', '#5a2ac0'],
  ['#ffb347', '#c96a08'],
  ['#ffffff', '#7a3fe0'],
];
export const TROPHY_ERAS = [-1000, 500, 1500, 1900];

export let trophyFirstRun = !save.trophy || !save.trophy.n;

export const levelShown: LevelState = {
  lv: save.level.lv,
  charge: save.level.charge,
  tints: save.level.tints.slice(),
};

export function syncTrophyFromSave(): void {
  trophyFirstRun = !save.trophy || !save.trophy.n;
  const old = save.trophy;
  save.trophy = {
    seen: old?.seen ?? {},
    n: old?.n ?? old?.legacy ?? {},
    kinds: old?.kinds ?? [],
    day: old?.day ?? '',
  };
  levelShown.lv = save.level.lv;
  levelShown.charge = save.level.charge;
  levelShown.tints = save.level.tints.slice();
}
syncTrophyFromSave();

export const tn = (key: string): number => save.trophy?.n[key] ?? 0;

const TW = 0;
const TB = 1;
const TP = 2;
const TO = 3;
const TX = 4;

const attrTrack = (
  id: string,
  i: number,
  name: string,
  steps: [number, number][],
): TrophyTrack => ({
  id,
  name,
  goal: (n) => `拥有 ${n} 张${ATTRIBUTES[i]!.name}达到 R 的卡`,
  steps,
  value: (s) => s.attr[i]!,
});

export const TROPHY_TRACKS: TrophyTrack[] = [
  { id: 'open', name: '开包', goal: (n) => `开启 ${n} 包`, steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: () => save.draws },
  { id: 'cards', name: '收藏', goal: (n) => `拥有 ${n} 张卡`, steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: () => save.codex.length },
  { id: 'level', name: '等级', goal: (n) => `升到 ${n} 级`, steps: [[10, TW], [30, TB], [80, TP], [110, TO], [160, TX]], value: () => levelShown.lv },
  { id: 'r', name: 'R', goal: (n) => `拥有 ${n} 张 R`, steps: [[10, TW], [100, TB], [300, TP], [800, TO], [1200, TX]], value: (s) => s.tiers[1]! },
  { id: 'sr', name: 'SR', goal: (n) => `拥有 ${n} 张 SR`, steps: [[1, TW], [20, TB], [80, TP], [250, TO], [350, TX]], value: (s) => s.tiers[2]! },
  { id: 'ssr', name: 'SSR', goal: (n) => `拥有 ${n} 张 SSR`, steps: [[1, TB], [5, TP], [15, TO], [25, TX]], value: (s) => s.tiers[3]! },
  { id: 'ur', name: 'UR', goal: (n) => `拥有 ${n} 张 UR`, steps: [[1, TP], [3, TO], [6, TX]], value: (s) => s.tiers[4]! },
  { id: 'rainbow', name: '全家福', goal: (n) => `集齐 ${n} 种稀有度`, steps: [[5, TP]], value: (s) => s.tiers.filter(Boolean).length },
  { id: 'places', name: '环游', goal: (n) => `收集 ${n} 个地区的人`, steps: [[20, TW], [40, TB], [55, TP], [63, TO], [66, TX]], value: (s) => s.places },
  { id: 'home', name: '同乡会', goal: (n) => `同一个地区收集 ${n} 人`, steps: [[30, TW], [100, TB], [250, TP], [450, TO], [500, TX]], value: (s) => s.placeMax },
  { id: 'eras', name: '穿越', goal: (n) => `五个时代各收集 ${n} 人`, steps: [[10, TW], [50, TB], [150, TP], [350, TO], [480, TX]], value: (s) => s.eraMin },
  { id: 'old', name: '上古', goal: (n) => `收集 ${n} 个公元前 5000 年以前出生的人`, steps: [[10, TW], [50, TB], [150, TP], [400, TO], [480, TX]], value: (s) => s.old },
  { id: 'now', name: '同时代', goal: (n) => `收集 ${n} 个 1950 年以后出生的人`, steps: [[10, TW], [40, TB], [120, TP], [300, TO], [350, TX]], value: (s) => s.now },
  { id: 'roles', name: '百业', goal: (n) => `收集 ${n} 种职业`, steps: [[40, TW], [80, TB], [110, TP], [135, TO], [145, TX]], value: (s) => s.roles },
  { id: 'elders', name: '长寿', goal: (n) => `收集 ${n} 位活过 80 岁的人`, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: (s) => s.elders },
  { id: 'century', name: '百岁', goal: (n) => `收集 ${n} 位活过 100 岁的人`, steps: [[1, TP], [3, TO], [5, TX]], value: (s) => s.century },
  { id: 'babies', name: '襁褓', goal: (n) => `收集 ${n} 个不满 1 岁的人`, steps: [[30, TW], [150, TB], [500, TP], [1200, TO], [1500, TX]], value: (s) => s.babies },
  { id: 'talents', name: '博学', goal: (n) => `收集 ${n} 种不同的天赋`, steps: [[60, TW], [120, TB], [170, TP], [200, TO], [212, TX]], value: (s) => s.talents },
  { id: 'gifted', name: '多才', goal: (n) => `拥有 ${n} 张带 3 个以上天赋的卡`, steps: [[10, TW], [60, TB], [250, TP], [700, TO], [900, TX]], value: (s) => s.gifted },
  { id: 'genius', name: '天纵', goal: (n) => `拥有 ${n} 个 SSR 以上的天赋`, steps: [[1, TB], [5, TP], [12, TO], [15, TX]], value: (s) => s.genius },
  { id: 'peak', name: '极致', goal: (n) => `拥有 ${n} 张单项属性达到 SSR 的卡`, steps: [[1, TB], [10, TP], [40, TO], [60, TX]], value: (s) => s.peak },
  { id: 'hex', name: '六边形', goal: (n) => `拥有 ${n} 张六项属性都不低于 60 的卡`, steps: [[1, TB], [10, TP], [40, TO], [70, TX]], value: (s) => s.hex },
  attrTrack('body', 0, '强健', [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('mind', 1, '聪慧', [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('joy', 2, '喜乐', [[20, TW], [100, TB], [250, TP], [700, TO], [960, TX]]),
  attrTrack('fame', 3, '闻名', [[1, TB], [3, TP], [8, TO], [12, TX]]),
  attrTrack('looks', 4, '俊美', [[10, TW], [60, TB], [200, TP], [500, TO], [720, TX]]),
  attrTrack('luck', 5, '幸运', [[5, TW], [20, TB], [60, TP], [150, TO], [210, TX]]),
  { id: 'kinds', name: '尝鲜', goal: (n) => `开过 ${n} 种卡包`, steps: [[3, TW], [10, TB], [25, TP], [40, TO], [55, TX]], value: () => save.trophy?.kinds.length ?? 0 },
  { id: 'ten', name: '豪气', goal: (n) => `开启 ${n} 个 10 张的卡包`, steps: [[1, TB], [5, TP], [20, TO], [30, TX]], value: () => tn('ten') },
  { id: 'gold', name: '淘金', goal: (n) => `开启 ${n} 个黄金包`, steps: [[1, TW], [5, TB], [15, TP], [30, TO], [36, TX]], value: () => tn('gold') },
  { id: 'blue', name: '识货', goal: (n) => `开启 ${n} 个稀有类卡包`, steps: [[3, TW], [15, TB], [50, TP], [120, TO], [150, TX]], value: () => tn('blue') },
  { id: 'twin', name: '双喜', goal: (n) => `${n} 次在一包里开出 2 张以上 SR`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: () => tn('twin') },
  { id: 'hot', name: '欧气', goal: (n) => `连续 ${n} 包都开出 R 以上`, steps: [[3, TW], [5, TB], [7, TP], [9, TO], [10, TX]], value: () => tn('hotMax') },
  { id: 'dry', name: '非酋', goal: (n) => `连续 ${n} 包只开出 N`, steps: [[8, TB], [12, TP], [15, TO], [16, TX]], value: () => tn('dryMax') },
  { id: 'night', name: '夜猫子', goal: (n) => `在凌晨 0–5 点开启 ${n} 包`, steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: () => tn('night') },
  { id: 'dawn', name: '早起', goal: (n) => `在清晨 5–8 点开启 ${n} 包`, steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: () => tn('dawn') },
  { id: 'streak', name: '常来', goal: (n) => `连续 ${n} 天开包`, steps: [[2, TW], [4, TB], [7, TP], [14, TO], [20, TX]], value: () => tn('streak') },
  { id: 'market', name: '常客', goal: (n) => `在市场领取 ${n} 包`, steps: [[10, TW], [40, TB], [100, TP], [250, TO], [300, TX]], value: () => tn('market') },
  { id: 'refresh', retired: true, name: '挑剔', goal: (n) => `刷新货架 ${n} 次`, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: () => tn('refresh') },
  { id: 'past', name: '前世', goal: (n) => `回忆起 ${n} 个前世`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: () => Object.keys(save.pastLives ?? {}).length },
  { id: 'namesake', name: '同名', goal: (n) => `找到 ${n} 个同名的人`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: () => Object.keys(save.nameOverrides ?? {}).length },
  { id: 'fav', name: '心头好', goal: (n) => `收藏 ${n} 张卡`, steps: [[5, TW], [20, TB], [50, TP], [100, TO], [120, TX]], value: () => save.favorites.length },
  { id: 'shares', name: '分享', goal: (n) => `分享 ${n} 次卡片`, steps: [[1, TW], [5, TB], [20, TP], [50, TO], [60, TX]], value: () => tn('shares') },
  { id: 'gifts', name: '礼物', goal: (n) => `领取 ${n} 份礼物`, steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: () => tn('gifts') },
  { id: 'ads', retired: true, name: '支持', goal: (n) => `${n} 次`, steps: [[3, TW], [10, TB], [30, TP], [80, TO], [120, TX]], value: () => tn('ads') },
  { id: 'total', name: '奖杯', goal: (n) => `获得 ${n} 个奖杯`, steps: [[20, TW], [50, TB], [90, TP], [140, TO], [190, TX]], value: (s) => s.total },
];

export const stepGoal = (track: TrophyTrack, k: number): number => track.steps[k]![0];
export const stepGrade = (track: TrophyTrack, k: number): number =>
  k < 0 ? -1 : track.steps[k]![1];

interface TrophyMemoEntry {
  tier: number;
  place: string;
  birth: number;
  era: number;
  life: number | null;
  age: number;
  role: string;
  hist: boolean;
  attr: number[];
  low: number;
  tags: [number, number][];
}

const trophyMemo = new Map<string, TrophyMemoEntry>();

export function trophyStats(): TrophyComputedStats {
  const s: TrophyComputedStats = {
    tiers: [0, 0, 0, 0, 0],
    attr: [0, 0, 0, 0, 0, 0],
    famous: 0,
    old: 0,
    now: 0,
    elders: 0,
    century: 0,
    babies: 0,
    gifted: 0,
    genius: 0,
    peak: 0,
    hex: 0,
    total: 0,
    places: 0,
    placeMax: 0,
    eraMin: 0,
    roles: 0,
    talents: 0,
  };
  const places = new Map<string, number>();
  const roles = new Set<string>();
  const talents = new Set<number>();
  const eras = [0, 0, 0, 0, 0];
  for (const key of save.codex) {
    let m = trophyMemo.get(key);
    if (!m) {
      try {
        const p = loadPerson(key);
        m = {
          tier: p.tier,
          place: p.place,
          birth: p.birth,
          era: TROPHY_ERAS.filter((y) => p.birth >= y).length,
          life: p.life,
          age: p.age,
          role: p.role,
          hist: !!p.historical,
          attr: p.attributes.map((a) => a.tier),
          low: Math.min(...p.attributes.map((a) => a.score)),
          tags: p.tags.map((t) => [t.i, t.tier]),
        };
      } catch {
        m = {
          tier: 0,
          place: '',
          birth: 0,
          era: 2,
          life: 0,
          age: 999,
          role: '',
          hist: false,
          attr: [0, 0, 0, 0, 0, 0],
          low: 0,
          tags: [],
        };
      }
      trophyMemo.set(key, m);
    }
    s.tiers[m.tier]!++;
    places.set(m.place, (places.get(m.place) ?? 0) + 1);
    eras[m.era]!++;
    roles.add(m.role);
    if (m.hist) s.famous++;
    if (m.birth < -5000) s.old++;
    if (m.birth >= 1950) s.now++;
    if (m.life !== null && m.life >= 960) s.elders++;
    if (m.life !== null && m.life >= 1200) s.century++;
    if (m.age < 12) s.babies++;
    m.attr.forEach((t, i) => {
      if (t >= 1) s.attr[i]!++;
    });
    if (m.attr.some((t) => t >= 3)) s.peak++;
    if (m.low >= 60) s.hex++;
    if (m.tags.length >= 3) s.gifted++;
    for (const [i, t] of m.tags) {
      talents.add(i);
      if (t >= 3) s.genius++;
    }
  }
  s.places = places.size;
  s.placeMax = Math.max(0, ...places.values());
  s.eraMin = Math.min(...eras);
  s.roles = roles.size;
  s.talents = talents.size;
  return s;
}

export function trophyStates(): TrophyState[] {
  const stats = trophyStats();
  const state = (track: TrophyTrack): TrophyState | null => {
    const value = track.value(stats) || 0;
    const reached = track.steps.filter(([n]) => value >= n).length;
    if (track.retired) {
      if (!reached) return null;
      track = { ...track, steps: track.steps.slice(0, reached) };
    }
    const done = reached >= track.steps.length;
    const level = Math.min(reached, track.steps.length - 1);
    const target = stepGoal(track, level);
    return {
      track,
      value,
      reached,
      done,
      level,
      target,
      ratio: done ? 1 : Math.min(1, value / target),
    };
  };
  const rest = TROPHY_TRACKS.filter((t) => t.id !== 'total')
    .map(state)
    .filter((x): x is TrophyState => x !== null);
  stats.total = rest.reduce((n, s) => n + s.reached, 0);
  return [...rest, state(TROPHY_TRACKS.find((t) => t.id === 'total')!)!];
}

let cupSeq = 0;
export const cupIcon = (level: number): string => {
  const g = Math.min(Math.max(level, 0), TROPHY_GRADES.length - 1);
  const rainbow = g === 4;
  const id = 'cupg' + ++cupSeq;
  const [a, b] = TROPHY_GRADES[g]!;
  const fill = rainbow ? `url(#${id})` : a;
  const line = rainbow ? '#8a63d2' : b;
  const defs = rainbow
    ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0" spreadMethod="repeat">${['#ff3d7f', '#ff9f0a', '#f5c400', '#18c98f', '#2f9bff', '#a855f7', '#ff3d7f'].map((c, i) => `<stop offset="${(i / 6).toFixed(3)}" stop-color="${c}"/>`).join('')}<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="-1 0" dur="2.6s" repeatCount="indefinite"/></linearGradient><linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".46" stop-color="#fff" stop-opacity=".72"/><stop offset=".52" stop-color="#fff" stop-opacity=".25"/><stop offset=".66" stop-color="#fff" stop-opacity="0"/><animateTransform attributeName="gradientTransform" type="translate" values="-1 0;1.2 0;1.2 0" keyTimes="0;.6;1" dur="2.6s" repeatCount="indefinite"/></linearGradient></defs>`
    : '';
  const bowl = 'M9 5h14v7a7 7 0 0 1-14 0z';
  const base =
    'M11.200 23h9.600a1.200 1.200 0 0 1 1.200 1.200v1.200a1.200 1.200 0 0 1-1.200 1.200h-9.600a1.200 1.200 0 0 1-1.200-1.200v-1.200a1.200 1.200 0 0 1 1.200-1.200z';
  const shine = rainbow
    ? `<path d="${bowl}" fill="url(#${id}s)"/><path d="${base}" fill="url(#${id}s)"/>`
    : '';
  return `<svg class="cup${rainbow ? ' rainbow' : ''}" viewBox="0 0 32 32" aria-hidden="true">${defs}<path d="M9 7H5.500c0 4 1.600 6.400 4.600 6.900M23 7h3.500c0 4-1.600 6.400-4.600 6.900" fill="none" stroke="${line}" stroke-width="2" stroke-linecap="round"/><path d="${bowl}" fill="${fill}" stroke="${line}" stroke-width="1"/><path d="M14.200 18.500h3.600l.7 4.500h-5z" fill="${line}"/><path d="${base}" fill="${fill}" stroke="${line}" stroke-width="1"/>${shine}<path d="M12 7.500v4.500a4 4 0 0 0 1.600 3.200" fill="none" stroke="#ffffffc0" stroke-width="1.400" stroke-linecap="round"/></svg>`;
};

export function trophyDay(): void {
  const today = dayKey();
  const t = save.trophy;
  if (!t?.n || t.day === today) return;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  t.n.streak = t.day === dayKey(y) ? tn('streak') + 1 : 1;
  t.day = today;
}

export function trophyOnPack(packKey: string, people: PersonSnapshot[]): void {
  const t = save.trophy;
  if (!t?.n) return;
  const name = String(packKey).split(':')[0]!;
  const kind = packKind(packKey);
  const n = t.n;
  const add = (k: string) => {
    n[k] = (n[k] ?? 0) + 1;
  };
  if (!t.kinds.includes(name)) t.kinds.push(name);
  if (packCards(packKey) === 10) add('ten');
  if (kind.shelf === 'gold') add('gold');
  if (kind.shelf === 'blue' || kind.shelf === 'purple') add('blue');
  if (people.filter((p) => p.tier >= 2).length >= 2) add('twin');
  if (people.every((p) => p.tier === 0)) {
    add('dry');
    n.dryMax = Math.max(n.dryMax ?? 0, n.dry!);
    n.hot = 0;
  } else {
    add('hot');
    n.hotMax = Math.max(n.hotMax ?? 0, n.hot!);
    n.dry = 0;
  }
  const h = new Date().getHours();
  if (h < 5) add('night');
  else if (h < 8) add('dawn');
}
