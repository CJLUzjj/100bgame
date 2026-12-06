import { NAME_LANGS } from '../data/nameData.js';
import {
  drawPerson,
  GIFT_BLOCKS,
  giftSlotAt,
  HISTORICAL_ROWS,
  identityOf,
  snapshot,
} from '../gen/generator.js';
import { latinNameLanguage, NAME_POOLS } from '../gen/names.js';
import { giftId, NAME_PACK_WEIGHTS, rollCardTier } from '../gen/packs.js';
import { randomFor, TOTAL } from '../gen/rng.js';
import type { PersonSnapshot } from '../types.js';

export const NAME_PACKS: Record<string, [string, string]> = {
  past: ['前世回忆包', '测一测你的前世是谁'],
  namesake: ['同名之缘包', '随机找到一个历史上和你同名同姓的人'],
};

export function namePackKindFor(packKey: string): 'past' | 'namesake' | null {
  const k = packKey.split(':')[0]!;
  return k === 'past' || k === 'namesake' ? k : null;
}

export function pastLifeForName(name: string): PersonSnapshot {
  let a = 0x811c9dc5;
  let b = 0x9e3779b1;
  for (const ch of name.normalize('NFKC')) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul((b + c) ^ (b >>> 15), 0x85ebca6b) >>> 0;
  }
  a = Math.imul(a ^ (a >>> 16), 0xc2b2ae35) >>> 0;
  b = Math.imul(b ^ (b >>> 13), 0x27d4eb2f) >>> 0;
  const r = randomFor(a, b);
  const tier = rollCardTier(NAME_PACK_WEIGHTS, r);
  if (tier === 4) {
    const row = HISTORICAL_ROWS[Math.floor(r() * HISTORICAL_ROWS.length)]!;
    const identity = identityOf(row[0]);
    return snapshot(identity, Math.floor(r() * (identity.maxAge + 1)));
  }
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  let last: PersonSnapshot | null = null;
  for (let n = 0; n < 200; n++) {
    const id = block ? giftId(giftSlotAt(tier, r())) : 1 + Math.floor(r() * TOTAL);
    const identity = identityOf(id);
    if (identity.historical) continue;
    const ages = block
      ? [0.3, 0.5, 0.7, 0.9].map((f) => Math.floor(identity.maxAge * f))
      : [Math.floor(r() * (identity.maxAge + 1))];
    for (const age of ages) {
      last = snapshot(identity, age);
      if (last.tier === tier) return last;
    }
  }
  return last ?? drawPerson();
}

const CHINA_PROFILES = ['chinaEarly', 'chinaImperial', 'chinaModern'];
const nameParts = (key: string) => {
  const [m, w, f] = NAME_POOLS[key]!;
  return { given: new Set([...m, ...w]), family: new Set(f) };
};

export function nameProfiles(name: string, langHint?: string): string[] {
  const has = (re: RegExp) => re.test(name);
  if (has(/[\u3040-\u30ff]/)) return ['japan'];
  if (has(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/)) return ['korea'];
  if (has(/[\u0b80-\u0bff]/)) return ['tamil'];
  if (has(/[\u0980-\u09ff]/)) return ['india', 'southasiaMuslim'];
  if (has(/[\u0900-\u097f\u0a00-\u0b7f\u0c00-\u0dff]/)) return ['india', 'tamil'];
  if (has(/[\u0e00-\u0e7f]/)) return ['thai'];
  if (has(/[\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/)) return ['southeast'];
  if (has(/[\u0590-\u05ff]/)) return ['west', 'westAncient'];
  if (has(/[\u0679\u0688\u0691\u06ba\u06be\u06c1\u06d2]/)) return ['southasiaMuslim'];
  if (has(/[\u0600-\u06ff\u0750-\u077f]/)) {
    return has(/[\u067e\u0686\u0698\u06af\u06cc\u06a9]/) ? ['persian', 'iran'] : ['west'];
  }
  if (has(/[\u0370-\u03ff]/)) return ['mediterranean', 'europe'];
  if (has(/[\u0400-\u04ff]/)) return ['russian'];
  if (has(/[\u1200-\u137f]/)) return ['eastafrica'];
  if (has(/[\u4e00-\u9fff\u3400-\u4dbf]/)) {
    const parts = name.split(/[·•・.\s]+/).filter(Boolean);
    if (parts.length > 1) {
      let best: string[] = [];
      let top = 0;
      for (const key of Object.keys(NAME_POOLS)) {
        if (key === 'early') continue;
        const { given, family } = nameParts(key);
        const hits = parts.filter((p) => given.has(p) || family.has(p)).length;
        if (hits > top) {
          top = hits;
          best = [key];
        } else if (hits && hits === top) best.push(key);
      }
      return best.length ? best : ['british', 'north', 'europe'];
    }
    for (const key of ['korea', 'vietnam', 'japan']) {
      const { given, family } = nameParts(key);
      for (let i = 1; i < name.length; i++) {
        if (family.has(name.slice(0, i)) && given.has(name.slice(i))) return [key];
      }
    }
    const lang = (langHint ?? (typeof navigator !== 'undefined' ? navigator.language : '')).toLowerCase();
    if (
      lang.startsWith('ja') &&
      !CHINA_PROFILES.some((k) => [...nameParts(k).family].some((f) => name.startsWith(f)))
    ) {
      return ['japan'];
    }
    if (lang.startsWith('ko')) return ['korea'];
    return CHINA_PROFILES;
  }
  if (has(/[a-z]/i)) return NAME_LANGS[latinNameLanguage(name)] ?? CHINA_PROFILES;
  return CHINA_PROFILES;
}

export const FAMOUS_BY_NAME = (() => {
  let map: Map<string, number> | null = null;
  const norm = (t: string) =>
    String(t || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s·•・.\-]/g, '');
  return (key: string): number | undefined => {
    if (!map) {
      map = new Map<string, number>();
      for (const row of HISTORICAL_ROWS) {
        for (const n of [row[1], row[16]]) {
          if (n && !map.has(norm(n))) map.set(norm(n), row[0]);
        }
      }
    }
    return map.get(norm(key));
  };
})();
