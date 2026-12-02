import type { LangCode } from '../types';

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

export const LANG_KEY = 'archive-lang';

export const LANG_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="3.5" width="12" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.6 12.6 8.5 6.3l2.9 6.3M6.6 10.5h3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="9.5" y="8.5" width="12" height="12" rx="3" fill="#fffdf8" stroke="currentColor" stroke-width="1.5"/><text x="15.5" y="18.3" text-anchor="middle" font-size="8.6" font-weight="700" fill="currentColor" font-family="system-ui,sans-serif">文</text></svg>';

/** 首屏登录壳使用的轻量标题/标语/语言标签表（不依赖完整 i18n 包即可渲染） */
export const SHELL_I18N: Record<LangCode, { num: string; rest: string; tagline: string; langLabel: string }> = {
  zh: { num: '1000亿', rest: '分之一', tagline: '从地球历史上的所有人类中抽一个！', langLabel: '语言' },
  en: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Draw one of every human who ever lived!', langLabel: 'Language' },
  'zh-Hant': { num: '1000億', rest: '分之一', tagline: '從地球歷史上的所有人類中抽一個！', langLabel: '語言' },
  ja: { num: '1 in\u00a0', rest: '100 Billion', tagline: '地球の歴史上すべての人類から1人を引こう！', langLabel: '言語' },
  ko: { num: '1 in\u00a0', rest: '100 Billion', tagline: '지구 역사상 모든 인류 중에서 한 명을 뽑아라!', langLabel: '언어' },
  es: { num: '1 in\u00a0', rest: '100 Billion', tagline: '¡Saca a una persona de toda la historia de la humanidad!', langLabel: 'Idioma' },
  pt: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Tire uma pessoa de toda a história da humanidade!', langLabel: 'Idioma' },
  fr: { num: '1 in\u00a0', rest: '100 Billion', tagline: "Tire une personne parmi toute l'histoire humaine !", langLabel: 'Langue' },
  de: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Zieh einen Menschen aus der ganzen Menschheitsgeschichte!', langLabel: 'Sprache' },
  it: { num: '1 in\u00a0', rest: '100 Billion', tagline: "Pesca una persona da tutta la storia dell'umanità!", langLabel: 'Lingua' },
  ru: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Вытяни одного человека из всей истории человечества!', langLabel: 'Язык' },
  ar: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'اسحب إنسانًا واحدًا من كل تاريخ البشرية!', langLabel: 'اللغة' },
  hi: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'पूरे मानव इतिहास से एक इंसान निकालो!', langLabel: 'भाषा' },
  id: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Tarik satu orang dari seluruh sejarah manusia!', langLabel: 'Bahasa' },
  tr: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Tüm insanlık tarihinden bir kişi çek!', langLabel: 'Dil' },
  vi: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'Rút một người từ toàn bộ lịch sử loài người!', langLabel: 'Ngôn ngữ' },
  th: { num: '1 in\u00a0', rest: '100 Billion', tagline: 'สุ่มหนึ่งคนจากประวัติศาสตร์มนุษย์ทั้งหมด!', langLabel: 'ภาษา' },
};

const VALID_LANGS = new Set<string>(LANGS.map(([code]) => code));

export function isSupportedLang(code: string | null | undefined): code is LangCode {
  return !!code && VALID_LANGS.has(code);
}

export function detectInitialLang(): LangCode {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (isSupportedLang(saved)) return saved;
  } catch {}
  const preferred =
    typeof navigator !== 'undefined'
      ? navigator.languages?.length
        ? navigator.languages
        : [navigator.language]
      : [];
  for (const locale of preferred) {
    if (!locale) continue;
    const [base, variant] = locale.toLowerCase().split(/[-_]/);
    const code =
      base === 'zh' && variant && ['hant', 'tw', 'hk', 'mo'].includes(variant) ? 'zh-Hant' : base;
    if (isSupportedLang(code)) return code;
  }
  return 'en';
}
