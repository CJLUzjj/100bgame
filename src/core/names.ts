import {
  NAME_DICT,
  NAME_SUFFIXES,
  NL_EARLY,
  NL_HAN,
  NL_LOCAL,
  NL_TOK,
  S2T,
  S2T_NAME,
  S2T_PHRASES,
} from '../data/nameData.js';
import {
  CHINESE_NAME_PARTS,
  CHINESE_SURNAMES,
  NAME_ADDITIONS,
  PROFILES,
} from '../data/worldData.js';
import { HISTORICAL_ROWS } from './historicalBase.js';
import { pick, randomFor, tokens } from './rng.js';

const combineNames = (first: string, last: string, join = ''): string[] =>
  tokens(first).flatMap((a) =>
    tokens(last)
      .filter((b) => a !== b)
      .map((b) => a + join + b),
  );

export const EARLY_BYS = combineNames(
  '赤/白/青/灰/远/冷/暖/斜/浅/深/薄/晚/晨/长/矮/静/南/北/东/西/野/初/细/旧/新',
  '石/风/雨/溪/羽/砂/雾/星/原/松/枝/崖/坡/湾/鹭/雀/浪/谷/岸/云/火/林',
);

export const EARLY_FIRST: [string[], string[]] = [
  combineNames(
    '阿/纳/伊/乌/桑/塔/洛/哈/米/卡/安/苏/达/库/图/巴/玛/多/亚/帕/格/布/诺/拉/努/奥/雅/兰/姆/凯/尤/吉/蒙/陶/扎/古',
    '卡/鲁/塔/安/罗/努/姆/克/瓦/蒙/勒/托/奎/坦/昆/都/凯/图/格/科/森/木/克安/罗克/库达/西/纳/达/穆/拉',
  ),
  combineNames(
    '伊/娜/乌/阿/艾/米/苏/塔/玛/拉/妮/露/达/茉/安/卡/雅/丽/夏/尤/莉/娅/莎/洛/梅/茵/珂/琪/希/萨/芙/爱',
    '拉/娜/玛/沙/纳/卡/安/娅/露/莉/露亚/琪/莎/琳/尼/希/妮/雅/妲/阿/娅拉/兰/米/雅娜/拉米/薇/西/达/伊娜/夏',
  ),
];

export const NAME_POOLS: Record<string, [string[], string[], string[]]> = Object.fromEntries(
  Object.entries(PROFILES).map(([key, [male, woman, family]]) => {
    const base = [male, woman, family].map(tokens);
    const additions = NAME_ADDITIONS.get(key) ?? [[], [], []];
    const expanded = base.map((list, i) => list.concat(additions[i] ?? []));
    if (key === 'early') {
      expanded[0]!.push(...EARLY_FIRST[0]);
      expanded[1]!.push(...EARLY_FIRST[1]);
      expanded[2]!.push(...EARLY_BYS);
    }
    if (CHINESE_NAME_PARTS[key]) {
      CHINESE_NAME_PARTS[key]!.forEach(([single, first, last], i) => {
        if (single) expanded[i]!.push(...tokens(single));
        expanded[i]!.push(...combineNames(first, last));
      });
      expanded[2]!.push(...CHINESE_SURNAMES);
    }
    return [key, expanded.map((list) => [...new Set(list)]) as [string[], string[], string[]]];
  }),
);

export const SURNAME_PROFILES = new Set([
  'turkish',
  'russian',
  'british',
  'iberian',
  'italian',
  'french',
  'brazil',
  'thai',
  'filipino',
  'southasiaMuslim',
  'eastafrica',
  'europe',
  'west',
  'india',
  'africa',
  'indoModern',
  'mediterranean',
  'spanish',
  'north',
  'persian',
  'swahili',
]);

export const NAME_LATIN = new Map<string, string>();
export const NAME_KEY = new Map<string, string>();

const NL_COMBO = (() => {
  const m = new Map<string, string>();
  const sp = (s: string) => s.split('/');
  const add = (A: [string, string], B: [string, string]) => {
    const [za, la] = A.map(sp);
    const [zb, lb] = B.map(sp);
    za!.forEach((a, i) =>
      zb!.forEach((b, j) => {
        if (a !== b && !m.has(a + b)) m.set(a + b, la![i]! + lb![j]!);
      }),
    );
  };
  add(NL_EARLY[0]!, NL_EARLY[1]!);
  add(NL_EARLY[2]!, NL_EARLY[3]!);
  add(NL_EARLY[4]!, NL_EARLY[5]!);
  return m;
})();

const nlCap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

export function nlPinyin(s: string): string | null {
  let out = '';
  for (const ch of s) {
    const p = NL_HAN[ch];
    if (!p) return null;
    out += (out && /^[aeo]/.test(p) ? "'" : '') + p;
  }
  return out ? nlCap(out) : null;
}

export function nlPart(part: string, key: string): string | null {
  const own = NL_TOK[key];
  if (own && own[part]) return own[part]!;
  if (NL_COMBO.has(part)) return NL_COMBO.get(part)!;
  if (part === '本') return 'ibn';
  if (part === '宾特') return 'bint';
  if (part.endsWith('娃')) {
    const base = own?.[part.slice(0, -1) + '夫'];
    if (base) return base + 'a';
  }
  for (const k in NL_TOK) {
    if (NL_TOK[k]![part]) return NL_TOK[k]![part]!;
  }
  return nlPinyin(part);
}

export function nlFamily(s: string, key: string): string {
  let best = '';
  for (const f of NAME_POOLS[key]?.[2] ?? []) {
    if (f.length > best.length && f.length < s.length && s.startsWith(f)) best = f;
  }
  return best;
}

export function latinName(
  zh: string,
  key: string,
  look: (part: string, key: string) => string | null = nlPart,
  join = ' ',
): string | null {
  if (zh.includes('·')) {
    const raw = zh.split('·');
    const own = NL_TOK[key] ?? {};
    const parts: (string | null)[] = [];
    for (let i = 0; i < raw.length; i++) {
      const two = raw[i]! + '·' + raw[i + 1];
      const dual =
        i + 1 < raw.length && own[two]
          ? look === nlPart
            ? own[two]!
            : (look(two, key) ?? own[two]!)
          : null;
      if (dual) {
        parts.push(dual);
        i++;
      } else {
        parts.push(look(raw[i]!, key));
      }
    }
    return parts.every(Boolean) ? parts.join(join) : null;
  }
  if (key.startsWith('china')) {
    const f = nlFamily(zh, key) || zh[0]!;
    const a = nlPinyin(f);
    const b = nlPinyin(zh.slice(f.length));
    return a && b ? a + ' ' + b : nlPinyin(zh);
  }
  const f = nlFamily(zh, key);
  if (f) {
    const a = look(f, key);
    const b = look(zh.slice(f.length), key);
    if (a && b) return a + join + b;
  }
  return look(zh, key);
}

export function registerLatinName(zh: string, key: string): string {
  if (!NAME_LATIN.has(zh)) {
    const latin = latinName(zh, key);
    if (latin) {
      NAME_LATIN.set(zh, latin);
      NAME_KEY.set(zh, key);
    }
  }
  return zh;
}

const S2T_RE = new RegExp(
  Object.keys(S2T_PHRASES)
    .sort((a, b) => b.length - a.length)
    .join('|') +
    '|(?<=[这那哪家心村城夜屋手梦眼地田水山林河院锅嘴怀肚脑队店厂园营库包箱袋镇宫寺庙子窑洞壶碗杯桶车船海湖池井泉巷街路房楼厅床柜窗门坑圈群这])里',
  'g',
);

const s2tChars = (s: string): string => {
  let o = '';
  for (const ch of s) o += S2T[ch] ?? ch;
  return o;
};

const S2T_CACHE = new Map<string, string>();
let S2T_FAMOUS: Set<string> | null = null;

export function toHant(s: string): string {
  let out = S2T_CACHE.get(s);
  if (out !== undefined) return out;
  S2T_FAMOUS ??= new Set(HISTORICAL_ROWS.map((r) => r[1]));
  if (NAME_LATIN.has(s) || S2T_FAMOUS.has(s)) {
    out = '';
    for (const ch of s) out += S2T_NAME[ch] ?? S2T[ch] ?? ch;
  } else {
    out = '';
    let last = 0;
    for (const m of s.matchAll(S2T_RE)) {
      const idx = m.index ?? 0;
      out += s2tChars(s.slice(last, idx)) + (m[0] === '里' ? '裡' : S2T_PHRASES[m[0]]!);
      last = idx + m[0].length;
    }
    out += s2tChars(s.slice(last));
  }
  if (S2T_CACHE.size > 20000) S2T_CACHE.clear();
  S2T_CACHE.set(s, out);
  return out;
}

const NAME_LOCAL_CACHE = new Map<string, string | null>();

export function localName(zh: string, lang: string): string | null {
  const key = NAME_KEY.get(zh);
  if (!key) return null;
  if (lang === 'ja' && /^(china|korea|japan)/.test(key)) {
    const n = toHant(zh);
    return key === 'japan' ? n.replace(/阿(?!部)/g, 'お').replace(/·/g, '・') : n;
  }
  const own = NL_LOCAL[lang]?.[key];
  if (!own) return null;
  const id = lang + '|' + zh;
  if (NAME_LOCAL_CACHE.has(id)) return NAME_LOCAL_CACHE.get(id) ?? null;
  const look = (part: string): string | null =>
    own[part] ??
    (part.endsWith('娃') && own[part.slice(0, -1) + '夫']
      ? own[part.slice(0, -1) + '夫']! + 'а'
      : null);
  const out = latinName(zh, key, look, lang === 'ko' ? '' : ' ');
  NAME_LOCAL_CACHE.set(id, out);
  return out;
}

export function profileNameBase(
  profile: { key: string; place: string },
  female: boolean,
  year: number,
  rng: () => number,
  id: number,
): string {
  const key = profile.key;
  const [male, woman, family] = NAME_POOLS[key]!;
  const givenPool = female ? woman : male;
  const given = pick(givenPool, rng);
  const suffix = pick(family, rng);
  const variant = randomFor(id, 0x3c3ae271);
  if (key.startsWith('china') || key === 'korea' || key === 'vietnam') return suffix + given;
  if (key === 'russian' && female) {
    return given + '·' + (suffix.endsWith('夫') ? suffix.slice(0, -1) + '娃' : suffix);
  }
  if (key === 'japan') return year < 1875 && rng() < 0.8 ? given + '·' + suffix : suffix + given;
  if (key === 'early') {
    const informal = year >= -3199 || rng() < 0.55;
    return informal && variant() < 0.08 ? given : suffix + '·' + given;
  }
  if (key === 'west' && year > 650 && year < 1860 && rng() < 0.57) {
    return given + (female ? '·宾特·' : '·本·') + suffix.split('·').at(-1)!;
  }
  const formal = SURNAME_PROFILES.has(key) && (year > 1500 || rng() < 0.37);
  if (formal && year >= 1650 && ['europe', 'spanish', 'north'].includes(key) && variant() < 0.42) {
    const second = pick(givenPool, variant);
    if (second !== given) return given + '·' + second + '·' + suffix;
  }
  return given + '·' + (key === 'west' ? suffix.split('·').at(-1)! : suffix);
}

export function profileName(
  profile: { key: string; place: string },
  female: boolean,
  year: number,
  rng: () => number,
  id: number,
): string {
  return registerLatinName(profileNameBase(profile, female, year, rng, id), profile.key);
}

const NAME_INDEX = (() => {
  const map = new Map<string, string[]>();
  for (const [lang, list] of Object.entries(NAME_DICT)) {
    for (const word of new Set(list.split(' '))) {
      if (word) {
        let bucket = map.get(word);
        if (!bucket) {
          bucket = [];
          map.set(word, bucket);
        }
        bucket.push(lang);
      }
    }
  }
  return map;
})();

export const deaccent = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[đĐ]/g, 'd')
    .replace(/ı/g, 'i')
    .replace(/ł/g, 'l')
    .toLowerCase();

export function latinNameLanguage(name: string): string {
  const score: Record<string, number> = {};
  const add = (lang: string, w: number) => {
    score[lang] = (score[lang] ?? 0) + w;
  };
  const letters: [RegExp, string, number][] = [
    [/[ñ]/i, 'es', 2.5],
    [/[ãõ]/i, 'pt', 3],
    [/[ç]/i, 'pt', 0.8],
    [/[ç]/i, 'fr', 0.8],
    [/[ç]/i, 'tr', 0.6],
    [/[ğşı]/i, 'tr', 4],
    [/[äöüß]/i, 'de', 1.6],
    [/[öü]/i, 'tr', 0.8],
    [/[éèêëàâîôûùœ]/i, 'fr', 1.6],
    [/[ìòù]/i, 'it', 1.2],
    [/[ąęłżźśćń]/i, 'de', 3],
    [/[őű]/i, 'de', 3],
    [/[åæø]/i, 'de', 3],
    [/[ăâđêôơư]|[ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i, 'vi', 5],
  ];
  for (const [re, lang, w] of letters) if (re.test(name)) add(lang, w);
  const words = deaccent(name).split(/[^a-z]+/).filter(Boolean);
  for (const [i, word] of words.entries()) {
    const known = NAME_INDEX.get(word) ?? NAME_INDEX.get(word.replace(/-/g, ''));
    if (known) for (const lang of known) add(lang, 3 / known.length);
    else {
      for (const [end, lang, w] of NAME_SUFFIXES) {
        if (word.length > end.length + 1 && word.endsWith(end)) {
          add(lang, w);
          break;
        }
      }
    }
    const firstTwo = words.slice(0, 2).join('');
    if (i === 0 && words.length > 1 && NAME_INDEX.get(firstTwo)) {
      for (const lang of NAME_INDEX.get(firstTwo)!) add(lang, 1);
    }
  }
  if (
    words.length &&
    words.every(
      (w) =>
        /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?(i|u|v|a|o|e|ai|ei|ao|ou|an|en|ang|eng|ong|ia|ie|iao|iu|ian|in|iang|ing|iong|ua|uo|uai|ui|uan|un|uang|ueng|ve|van|vn|er)+$/.test(
          w,
        ) && w.length <= 12,
    )
  ) {
    add('zh', 1.2);
  }
  const langs = (navigator.languages?.length ? navigator.languages : [navigator.language || '']).map(
    (l) => l.toLowerCase().slice(0, 2),
  );
  const phone: Record<string, string> = {
    en: 'en', es: 'es', pt: 'pt', fr: 'fr', it: 'it', de: 'de', nl: 'de', pl: 'de',
    sv: 'de', da: 'de', nb: 'de', fi: 'de', cs: 'de', hu: 'de', ro: 'de', ru: 'ru',
    uk: 'ru', tr: 'tr', vi: 'vi', th: 'th', tl: 'tl', fil: 'tl', id: 'id', ms: 'id',
    ko: 'ko', ja: 'ja', zh: 'zh', ar: 'ar', fa: 'fa', hi: 'hi', ur: 'ur', bn: 'hi',
    sw: 'ea', am: 'ea', yo: 'wa', ig: 'wa', ha: 'wa',
  };
  const prior = phone[langs[0] ?? ''];
  if (prior) add(prior, 0.7);
  const best = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!best.length || (best[0]![1] <= 0.7 && !prior)) return 'en';
  return best[0]![0];
}
