import type { I18nPack, LangCode } from '../types';
import { populateI18nData } from '../data/i18nData';
import { localName, NAME_LATIN, toHant } from './names';
import { WU_ZETIAN_ROLES } from './rng';
import { historicalProfileWishes, WISH_CALLS, WU_ZETIAN_EMPRESS_WISH } from './wishes';

export const LANGS: [LangCode, string][] = [
  ['en', 'English'],
  ['zh', '简体中文'],
  ['zh-Hant', '繁體中文'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['es', 'Español'],
  ['pt', 'Português'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['ru', 'Русский'],
  ['ar', 'العربية'],
  ['hi', 'हिन्दी'],
  ['id', 'Bahasa Indonesia'],
  ['tr', 'Türkçe'],
  ['vi', 'Tiếng Việt'],
  ['th', 'ไทย'],
];

export const I18N: Record<string, I18nPack> = {};

export function i18nWishes(lang: string, M: Record<string, string>): void {
  const W = I18N[lang]!.words;
  for (const [pattern, opts] of WISH_CALLS) {
    const ep = M[pattern];
    if (!ep || pattern === '{}') continue;
    const zo = opts.map((o) => o.split('/'));
    const eo = opts.map((o) => M[o]?.split('/'));
    if (eo.some((x) => !x)) continue;
    const indexed = /\{\d\}/.test(ep);
    const walk = (k: number, zt: string, picks: number[]): void => {
      if (k === zo.length) {
        let n = 0;
        W[zt] = indexed
          ? ep.replace(/\{(\d)\}/g, (_, d: string) => eo[Number(d)]![picks[Number(d)]!]!)
          : ep.replace(/\{\}/g, () => eo[n]![picks[n++]!]!);
        return;
      }
      zo[k]!.forEach((z, i) => walk(k + 1, zt.replace('{}', z), [...picks, i]));
    };
    walk(0, pattern, []);
  }
}

populateI18nData(I18N, i18nWishes, WISH_CALLS, WU_ZETIAN_EMPRESS_WISH, WU_ZETIAN_ROLES);

for (const [locale, [quota, limit]] of Object.entries({
  en: ['Gifts claimed today: $1 / $2', 'Daily gift limit reached'],
  ja: ['今日受け取ったギフト：$1 / $2', '今日のギフト受け取り上限に達しました'],
  ko: ['오늘 받은 선물: $1 / $2', '오늘 받을 수 있는 선물을 모두 받았습니다'],
  es: ['Regalos recibidos hoy: $1 / $2', 'Has alcanzado el límite diario de regalos'],
  pt: ['Presentes resgatados hoje: $1 / $2', 'Você atingiu o limite diário de presentes'],
  fr: ['Cadeaux reçus aujourd’hui : $1 / $2', 'Limite quotidienne de cadeaux atteinte'],
  de: ['Heute erhaltene Geschenke: $1 / $2', 'Tägliches Geschenkelimit erreicht'],
  it: ['Regali riscattati oggi: $1 / $2', 'Limite giornaliero di regali raggiunto'],
  ru: ['Подарков получено сегодня: $1 / $2', 'Достигнут дневной лимит подарков'],
  ar: ['الهدايا المستلمة اليوم: $1 / $2', 'بلغت الحد اليومي للهدايا'],
  hi: ['आज लिए गए उपहार: $1 / $2', 'आज के उपहारों की सीमा पूरी हो गई'],
  id: ['Hadiah yang diklaim hari ini: $1 / $2', 'Batas hadiah harian tercapai'],
  tr: ['Bugün alınan hediyeler: $1 / $2', 'Günlük hediye sınırına ulaşıldı'],
  vi: ['Quà đã nhận hôm nay: $1 / $2', 'Đã đạt giới hạn nhận quà hôm nay'],
  th: ['ของขวัญที่รับวันนี้: $1 / $2', 'ถึงขีดจำกัดการรับของขวัญวันนี้แล้ว'],
} as Record<string, [string, string]>)) {
  if (I18N[locale]) {
    I18N[locale]!.pats.giftQuota = quota;
    I18N[locale]!.words['今日礼物已领完'] = limit;
  }
}

if (I18N.en) {
  Object.assign(I18N.en.words, { 关于: 'About', 隐私政策: 'Privacy policy', 联系: 'Contact' });
}

for (const [code, label] of Object.entries({
  en: 'Home',
  ja: 'ホーム',
  ko: '홈',
  es: 'Inicio',
  pt: 'Início',
  fr: 'Accueil',
  de: 'Start',
  it: 'Home',
  ru: 'Главная',
  ar: 'الرئيسية',
  hi: 'होम',
  id: 'Beranda',
  tr: 'Ana sayfa',
  vi: 'Trang chủ',
  th: 'หน้าหลัก',
})) {
  if (I18N[code]) I18N[code]!.words['主页'] = label;
}

export const I18N_PATS: [string, RegExp][] = [
  ['lv', /^([\d,]+) 级$/],
  ['lvSplash', /^([\d,]+)级$/],
  ['pts', /^([\d,]+) 分$/],
  ['cards', /^([\d,]+)张$/],
  ['times', /^([\d,]+) ?次$/],
  ['countX', /^×([\d,]+)$/],
  ['bornDBC', /^公元前([\d,]+)年([\d,]+)月([\d,]+)日出生$/],
  ['bornD', /^公元([\d,]+)年([\d,]+)月([\d,]+)日出生$/],
  ['yearAD', /^公元([\d,]+)年$/],
  ['yearsM', /^年([\d,]+)个月$/],
  ['quote', /^「(.+)」$/],
  ['rankOf', /^第 ([\d,]+) 名 \/ ([\d,]+) 人$/],
  ['rankN', /^第 ([\d,]+) 名$/],
  ['peopleN', /^([\d,]+) 人$/],
  ['beyond', /^超越了 ([\d.]+)% 的人类。$/],
  ['tooEarly', /^(.+)要到 (-?\d+) 年前后才出现。$/],
  ['bornBC', /^公元前([\d,]+)年出生$/],
  ['bornMBC', /^公元前([\d,]+)年([\d,]+)月出生$/],
  ['bornM', /^公元([\d,]+)年([\d,]+)月出生$/],
  ['topOf', /^全人类排名前([\d,]+)分之一$/],
  ['born', /^(?:公元)?([\d,]+)年出生$/],
  ['yearBC', /^公元前([\d,]+)年$/],
  ['year', /^([\d,]+)年$/],
  ['ageY', /^([\d,]+)岁$/],
  ['ageYM', /^([\d,]+)岁([\d,]+)个月$/],
  ['ageM', /^([\d,]+)个月$/],
  ['yearsMonths', /^岁([\d,]+)个月$/],
  ['collected', /^已收录 ([\d,]+) 张卡 · ([\d,]+) 张已收藏$/],
  ['rankAria', /^(\w+) ([\d,]+)，查看卡片排名$/],
  ['attrAria', /^(.+)，([\d,]+) 分(?:，(\w+)级)?，超越了 ([\d.]+)% 的人类，查看排名$/],
  ['giftQuota', /^今日已领取 (\d+) \/ (\d+) 份礼物$/],
  ['shelfReset', /^货架重置$/],
  ['goldLv', /^([\d,]+)级可免费领取$/],
  ['g_open', /^开启 ([\d,]+) 包$/],
  ['g_cards', /^拥有 ([\d,]+) 张卡$/],
  ['g_level', /^升到 ([\d,]+) 级$/],
  ['g_tier', /^拥有 ([\d,]+) 张 (R|SR|SSR|UR)$/],
  ['g_rainbow', /^集齐 ([\d,]+) 种稀有度$/],
  ['g_places', /^收集 ([\d,]+) 个地区的人$/],
  ['g_home', /^同一个地区收集 ([\d,]+) 人$/],
  ['g_eras', /^五个时代各收集 ([\d,]+) 人$/],
  ['g_old', /^收集 ([\d,]+) 个公元前 5000 年以前出生的人$/],
  ['g_now', /^收集 ([\d,]+) 个 1950 年以后出生的人$/],
  ['g_roles', /^收集 ([\d,]+) 种职业$/],
  ['g_elders', /^收集 ([\d,]+) 位活过 80 岁的人$/],
  ['g_century', /^收集 ([\d,]+) 位活过 100 岁的人$/],
  ['g_babies', /^收集 ([\d,]+) 个不满 1 岁的人$/],
  ['g_talents', /^收集 ([\d,]+) 种不同的天赋$/],
  ['g_gifted', /^拥有 ([\d,]+) 张带 3 个以上天赋的卡$/],
  ['g_genius', /^拥有 ([\d,]+) 个 SSR 以上的天赋$/],
  ['g_peak', /^拥有 ([\d,]+) 张单项属性达到 SSR 的卡$/],
  ['g_hex', /^拥有 ([\d,]+) 张六项属性都不低于 60 的卡$/],
  ['g_attr', /^拥有 ([\d,]+) 张(.+)达到 R 的卡$/],
  ['g_kinds', /^开过 ([\d,]+) 种卡包$/],
  ['g_ten', /^开启 ([\d,]+) 个 10 张的卡包$/],
  ['g_gold', /^开启 ([\d,]+) 个黄金包$/],
  ['g_blue', /^开启 ([\d,]+) 个稀有类卡包$/],
  ['g_twin', /^([\d,]+) 次在一包里开出 2 张以上 SR$/],
  ['g_hot', /^连续 ([\d,]+) 包都开出 R 以上$/],
  ['g_dry', /^连续 ([\d,]+) 包只开出 N$/],
  ['g_night', /^在凌晨 0–5 点开启 ([\d,]+) 包$/],
  ['g_dawn', /^在清晨 5–8 点开启 ([\d,]+) 包$/],
  ['g_streak', /^连续 ([\d,]+) 天开包$/],
  ['g_market', /^在市场领取 ([\d,]+) 包$/],
  ['g_refresh', /^刷新货架 ([\d,]+) 次$/],
  ['g_past', /^回忆起 ([\d,]+) 个前世$/],
  ['g_namesake', /^找到 ([\d,]+) 个同名的人$/],
  ['g_fav', /^收藏 ([\d,]+) 张卡$/],
  ['g_shares', /^分享 ([\d,]+) 次卡片$/],
  ['g_gifts', /^领取 ([\d,]+) 份礼物$/],
  ['g_total', /^获得 ([\d,]+) 个奖杯$/],
  ['expGain', /^(.+) exp\+([\d,]+)$/],
  ['pastOf', /^(.+)的前世是：$/],
  ['packN', /^(.+包) ([\d,]+)张$/],
  ['rarePack', /^稀有(.+)包$/],
  ['pack', /^(.+)包$/],
];

export let LANG: LangCode = 'zh';
export const LANG_KEY = 'archive-lang';

export function langReady(code: string | null | undefined): code is LangCode {
  return code === 'zh' || (!!code && !!I18N[code]?.ready);
}

export function detectLang(): LangCode {
  const supported = (code: string | null | undefined): code is LangCode =>
    !!code && LANGS.some(([available]) => available === code) && langReady(code);
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (supported(saved)) return saved;
  } catch {}
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const locale of preferred) {
    if (!locale) continue;
    const [base, variant] = locale.toLowerCase().split(/[-_]/);
    const code =
      base === 'zh' && variant && ['hant', 'tw', 'hk', 'mo'].includes(variant) ? 'zh-Hant' : base;
    if (supported(code)) return code;
  }
  return 'en';
}

export const HAN = /[一-鿿]/;

export function trIn(lang: string, s: string): string | null {
  const pack = I18N[lang];
  if (!pack) return null;
  const hit = pack.words[s];
  if (hit !== undefined) return hit;
  if (s.startsWith('「') && s.endsWith('」')) {
    const wish = s.slice(1, -1);
    const translation = (lang === 'en' ? historicalProfileWishes.get(wish) : null) ?? pack.words[wish];
    const quoteTpl = pack.pats.quote;
    return translation && translation !== wish && typeof quoteTpl === 'string'
      ? quoteTpl.replace('$1', () => translation)
      : null;
  }
  for (const [id, re] of I18N_PATS) {
    const m = s.match(re);
    if (!m) continue;
    const tpl = pack.pats[id];
    if (tpl === undefined) continue;
    const num = (x: string): string =>
      /^\d{1,3}(,\d{3})+$/.test(x)
        ? Number(x.replace(/,/g, '')).toLocaleString(lang === 'zh-Hant' ? 'zh' : lang)
        : x;
    if (typeof tpl === 'function') {
      return tpl(
        ...m.slice(1).map((x) =>
          x === undefined
            ? ''
            : HAN.test(x)
              ? tr(x, lang)
              : /^[\d,]+$/.test(x)
                ? x.replace(/,/g, '')
                : x,
        ),
      );
    }
    return tpl.replace(/\$(\d)/g, (_, i: string) => {
      const x = m[Number(i)] ?? '';
      return HAN.test(x) ? tr(x, lang) : num(x);
    });
  }
  if (s.includes(' · ')) {
    const parts = s.split(' · ').map((p) => tr(p, lang));
    return parts.join(' · ');
  }
  return null;
}

export function tr(s: string, lang: string = LANG): string {
  if (lang === 'zh' || !s || !HAN.test(s)) return s;
  if (lang === 'zh-Hant') return I18N[lang]?.words[s] ?? toHant(s);
  const t = s.trim();
  if (!t) return s;
  if (lang !== 'zh-Hant') {
    const latin = NAME_LATIN.get(t);
    if (latin) {
      const n = localName(t, lang) ?? latin;
      return t === s ? n : s.replace(t, n);
    }
  }
  let out = trIn(lang, t) ?? (lang !== 'en' ? trIn('en', t) : null);
  if (out === null) return s;
  const post = I18N[lang]?.post;
  if (post) out = post(out);
  return t === s ? out : s.replace(t, out);
}

const I18N_ATTRS = ['aria-label', 'title', 'placeholder', 'alt'] as const;
const i18nSrc = new WeakMap<Node, { src: string; out: string }>();
type AttrStampedElement = Element & Record<string, { src: string; out: string } | undefined>;

const I18N_SKIP: NodeFilter = {
  acceptNode: (n) =>
    n.nodeName === 'SCRIPT' || n.nodeName === 'STYLE'
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
};

function trAttrs(el: Element): void {
  const stamped = el as AttrStampedElement;
  for (const a of I18N_ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const key = '__i18n_' + a;
    const known = stamped[key];
    if (known && v === known.out) continue;
    if (!HAN.test(v)) continue;
    const out = tr(v);
    stamped[key] = { src: v, out };
    if (out !== v) el.setAttribute(a, out);
  }
}

export function trNode(node: Node): void {
  if (node.nodeType === 3) {
    const v = node.nodeValue ?? '';
    const known = i18nSrc.get(node);
    if (known && v === known.out) return;
    const src = known && v === known.out ? known.src : v;
    if (!HAN.test(src) && !known) return;
    const out = tr(src);
    i18nSrc.set(node, { src, out });
    if (out !== v) node.nodeValue = out;
  } else if (node.nodeType === 1) {
    const el = node as Element;
    if (el.closest('script,style')) return;
    trAttrs(el);
    const w = document.createTreeWalker(
      el,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      I18N_SKIP,
    );
    let n = w.nextNode();
    while (n) {
      if (n.nodeType === 3) trNode(n);
      else if (n !== el) {
        const childEl = n as Element;
        for (const a of I18N_ATTRS) {
          if (childEl.hasAttribute(a)) {
            trAttrs(childEl);
            break;
          }
        }
      }
      n = w.nextNode();
    }
  }
}

let i18nObserver: MutationObserver | null = null;

export function i18nWatch(): void {
  i18nObserver?.disconnect();
  if (LANG === 'zh') return;
  trNode(document.body);
  i18nObserver = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') trNode(m.target);
      else if (m.type === 'attributes') trAttrs(m.target as Element);
      else {
        for (const n of m.addedNodes) {
          if (n.nodeType === 3 || (n.nodeType === 1 && !(n as Element).closest?.('script,style'))) {
            trNode(n);
          }
        }
      }
    }
  });
  i18nObserver.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...I18N_ATTRS],
  });
}

export function i18nRestore(): void {
  const w = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    I18N_SKIP,
  );
  let n: Node | null = w.currentNode;
  while (n) {
    if (n.nodeType === 3) {
      const k = i18nSrc.get(n);
      if (k && n.nodeValue === k.out) n.nodeValue = k.src;
      i18nSrc.delete(n);
    } else if (n.nodeType === 1) {
      const el = n as AttrStampedElement;
      for (const a of I18N_ATTRS) {
        const key = '__i18n_' + a;
        const k = el[key];
        if (k && el.getAttribute(a) === k.out) el.setAttribute(a, k.src);
        delete el[key];
      }
    }
    n = w.nextNode();
  }
}

export function setLang(code: LangCode, persist = true): void {
  i18nObserver?.disconnect();
  i18nRestore();
  LANG = code;
  document.documentElement.lang = code;
  const heading = document.getElementById('gameTitle');
  if (heading?.firstElementChild) heading.firstElementChild.textContent = tr('1000亿');
  if (heading?.lastChild) heading.lastChild.nodeValue = tr('分之一');
  const tagline = document.getElementById('gameTagline');
  if (tagline) tagline.textContent = tr('从地球历史上的所有人类中抽一个！');
  document.title = tr('1000亿分之一');
  if (persist) {
    try {
      localStorage.setItem(LANG_KEY, code);
    } catch {}
  }
  i18nWatch();
  document.dispatchEvent(new Event('langchange'));
}

export const LANG_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="3.5" width="12" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.6 12.6 8.5 6.3l2.9 6.3M6.6 10.5h3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="9.5" y="8.5" width="12" height="12" rx="3" fill="#fffdf8" stroke="currentColor" stroke-width="1.5"/><text x="15.5" y="18.3" text-anchor="middle" font-size="8.6" font-weight="700" fill="currentColor" font-family="system-ui,sans-serif">文</text></svg>';
