// What languages have to say about numbers and dates: names of months and days from Intl, and shapes of digits.
import { entryOf } from '../../core/entries.ts';

// Windows' numbers for a language (the low ten bits) and those for a language and country that differ from its usual ones.
const LANGUAGES: Readonly<Record<number, string>> = Object.fromEntries(
  (
    '1 ar,2 bg,3 ca,4 zh-Hans,5 cs,6 da,7 de,8 el,9 en,a es,b fi,c fr,d he,e hu,f is,10 it,11 ja,12 ko,13 nl,14 nb,15 pl,16 pt-BR,17 rm,18 ro,19 ru,1a hr,1b sk,' +
    '1c sq,1d sv,1e th,1f tr,20 ur,21 id,22 uk,23 be,24 sl,25 et,26 lv,27 lt,28 tg,29 fa,2a vi,2b hy,2c az,2d eu,2f mk,36 af,37 ka,38 fo,39 hi,3a mt,3c ga,3e ms,' +
    '3f kk,40 ky,41 sw,43 uz,44 tt,45 bn,46 pa,47 gu,48 or,49 ta,4a te,4b kn,4c ml,4d as,4e mr,4f sa,50 mn,52 cy,53 km,54 lo,56 gl,57 kok,5a syr,5b si,5e am,' +
    '61 ne,63 ps,64 fil,65 dv,68 ha,6e lb,6f kl,7e br,80 ug,81 mi,82 oc,83 co,84 gsw,85 sah,87 rw,8c prs,91 gd'
  )
    .split(',')
    .map((entry) => [parseInt(entry, 16), entry.slice(entry.indexOf(' ') + 1)]),
);
const COUNTRIES: Readonly<Record<number, string>> = {
  0x404: 'zh-Hant-TW', 0xc04: 'zh-Hant-HK', 0x1404: 'zh-Hant-MO', 0x804: 'zh-Hans-CN', 0x1004: 'zh-Hans-SG', 0x807: 'de-CH',
  0xc07: 'de-AT', 0x809: 'en-GB', 0xc09: 'en-AU', 0x1009: 'en-CA', 0x4009: 'en-IN', 0x80a: 'es-MX', 0x80c: 'fr-BE',
  0xc0c: 'fr-CA', 0x100c: 'fr-CH', 0x810: 'it-CH', 0x813: 'nl-BE', 0x814: 'nn', 0x816: 'pt-PT', 0x81a: 'sr-Latn',
  0xc1a: 'sr-Cyrl', 0x141a: 'bs', 0x82c: 'az-Cyrl', 0x843: 'uz-Cyrl',
};

export function languageTag(id: number | undefined): string | undefined {
  return id === undefined ? undefined : COUNTRIES[id] ?? LANGUAGES[id & 0x3ff];
}

// 'en-US' and 'de' as such a number. Countries that make no difference here are left out: 'es-AR' is Spanish.
export function languageId(tag: string): number | undefined {
  const wanted = tag.toLowerCase().replace(/^no\b/, 'nb'), [language = '', place = ''] = wanted.split('-');
  for (const [id, name] of Object.entries(COUNTRIES)) {
    const own = name.toLowerCase();
    if (`${wanted}-`.startsWith(`${own}-`) || (place && own.startsWith(`${language}-`) && own.endsWith(`-${place}`)))
      return Number(id);
  }
  if (language === 'zh') return place === 'hant' ? 0x404 : 0x804;
  const found = Object.entries(LANGUAGES).find(([, own]) => own.split('-')[0] === language);
  return found && (Number(found[0]) | 0x400);
}

const formats = new Map<string, Intl.DateTimeFormat>();
export function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(options);
  let format = formats.get(key);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options });
    } catch {
      format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options });
    }
    formats.set(key, format);
  }
  return format;
}
export const partOf = (format: Intl.DateTimeFormat, date: Date, type: Intl.DateTimeFormatPartTypes | 'relatedYear'): string =>
  format.formatToParts(date).find((part) => part.type === String(type))?.value ?? '';

// English is American whatever the country: Excel has no 'Sept'.
const plain = (locale: string): string => (locale.startsWith('en') ? 'en-US' : `${locale}-u-ca-gregory-nu-latn`);

// `withDay`: some languages decline a month that has a day before it.
export function monthName(month: number, width: 'long' | 'short', locale: string, withDay = false): string {
  const name = partOf(
    dateFormat(plain(locale), { month: width, ...(withDay && { day: 'numeric' }) }),
    new Date(Date.UTC(2001, month - 1, 1)),
    'month',
  );
  if (width === 'long' || !/^\d+$/.test(name)) return name;
  // Intl has a number for the short name beside a day in Czech and Finnish, and always in Bulgarian and Lithuanian. Excel has names.
  return monthName(month, withDay ? 'short' : 'long', locale);
}

// Sunday is 0.
export const dayName = (day: number, width: 'long' | 'short', locale: string): string =>
  partOf(dateFormat(plain(locale), { weekday: width }), new Date(Date.UTC(2001, 6, 1 + day)), 'weekday');

// Outside of English, what the language calls the halves of a day.
export function halfName(hour: number, locale: string): string | undefined {
  if (locale.startsWith('en')) return undefined;
  return (
    partOf(dateFormat(plain(locale), { hour: 'numeric', hourCycle: 'h12' }), new Date(Date.UTC(2001, 0, 1, hour)), 'dayPeriod') ||
    undefined
  );
}

// The month that a word means in a language, from 1, if it is one: 'März' or 'mrt.'
const monthNames = new Map<string, ReadonlyMap<string, number>>();
const bare = (name: string): string => name.toLowerCase().replace(/\.$/, '');

export function monthNamed(word: string, locale: string): number | undefined {
  let names = monthNames.get(locale);
  if (!names) {
    const all = Array.from({ length: 12 }, (_, i) =>
      (['long', 'short'] as const).flatMap((width) =>
        [false, true].map((withDay) => [bare(monthName(i + 1, width, locale, withDay)), i + 1] as const),
      ),
    );
    monthNames.set(locale, (names = new Map(all.flat())));
  }
  return names.get(bare(word));
}

export interface Separators {
  readonly decimal: string;
  readonly group: string;
  readonly further: number;                // digits in each group but the last one, which has three: 2 in India
}
const AMERICAN: Separators = { decimal: '.', group: ',', further: 3 }, separators = new Map<string, Separators>();

export function separatorsOf(locale: string | undefined): Separators {
  if (locale === undefined || locale === 'en-US') return AMERICAN;
  let result = separators.get(locale);
  if (!result) {
    const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5),
      value = (type: string): string | undefined => parts.find((part) => part.type === type)?.value;
    const groups = parts.filter(({ type }) => type === 'integer');
    separators.set(
      locale,
      (result = {
        decimal: value('decimal') ?? '.',
        group: value('group') ?? ',',
        further: groups.at(-2)?.value.length === 2 ? 2 : 3,
      }),
    );
  }
  return result;
}

// ---- digits ----

// The zero of each script, by the number that format codes have for it.
const ZEROS: Readonly<Record<number, number>> = {
  0x02: 0x0660, 0x03: 0x06f0, 0x04: 0x0966, 0x05: 0x09e6, 0x06: 0x0a66, 0x07: 0x0ae6, 0x08: 0x0b66, 0x09: 0x0be6, 0x0a: 0x0c66,
  0x0b: 0x0ce6, 0x0c: 0x0d66, 0x0d: 0x0e50, 0x0e: 0x0ed0, 0x0f: 0x0f20, 0x10: 0x1040, 0x12: 0x17e0, 0x13: 0x1810,
};

export function withDigits(text: string, script: number): string {
  const zero = ZEROS[script];
  return zero === undefined ? text : text.replace(/\d/g, (digit) => String.fromCharCode(zero + Number(digit)));
}

const SCRIPTS: Readonly<Record<string, number>> = {
  ar: 0x02, fa: 0x03, ur: 0x03, prs: 0x03, ps: 0x03, hi: 0x04, mr: 0x04, ne: 0x04, sa: 0x04, kok: 0x04, bn: 0x05, as: 0x05,
  pa: 0x06, gu: 0x07, or: 0x08, ta: 0x09, te: 0x0a, kn: 0x0b, ml: 0x0c, th: 0x0d, lo: 0x0e, km: 0x12,
};

// LibreOffice's [NatNum1] to [NatNum8]: digits one by one, small, large and wide, the same as they are said, and shorter.
export function withNativeDigits(text: string, style: number, locale: string): string {
  if (/^(?:zh|ja|ko)/.test(locale)) return withChineseDigits(text, (((style - 1) % 3) + 1) as 1 | 2 | 3, locale, style > 3);
  return style === 1 ? withDigits(text, entryOf(SCRIPTS, locale.split('-')[0]!) ?? 0) : text;
}

// Chinese and Japanese numerals: their digits, then ten, hundred, thousand, and ten thousand and its powers.
const NUMERALS: Readonly<Record<string, readonly [digits: string, units: string, powers: string]>> = {
  'zh1': ['○一二三四五六七八九', '十百千', '万亿兆'], 'zh2': ['零壹贰叁肆伍陆柒捌玖', '拾佰仟', '万亿兆'],
  'hant1': ['○一二三四五六七八九', '十百千', '萬億兆'], 'hant2': ['零壹貳參肆伍陸柒捌玖', '拾佰仟', '萬億兆'],
  'ja1': ['〇一二三四五六七八九', '十百千', '万億兆'], 'ja2': ['〇壱弐参四伍六七八九', '拾百阡', '萬億兆'],
  'ko1': ['０一二三四五六七八九', '十百千', '万億兆'], 'ko2': ['零壹貳參四伍六七八九', '拾百千', '萬億兆'],
};

// `spoken`: 1234 is 一千二百三十四, else it is 一二三四.
export function withChineseDigits(text: string, style: 1 | 2 | 3, locale: string, spoken: boolean): string {
  if (style === 3) return text.replace(/\d/g, (digit) => String.fromCharCode(0xff10 + Number(digit)));
  const script = locale.startsWith('zh-Hant') ? 'hant' : ['ja', 'ko'].find((tag) => locale.startsWith(tag)) ?? 'zh';
  const [digits, units, powers] = entryOf(NUMERALS, script + style)!;
  const one = (digit: string): string => digits[Number(digit)]!;
  if (!spoken) return text.replace(/\d/g, one);
  const omitsOne = script === 'ja' && style === 1, saysZero = script === 'zh' || script === 'hant';
  return text.replace(/\d+(?:\.\d+)?/, (number) => {
    const [whole = '', fraction] = number.split('.');
    let out = '', zeros = false;
    [...whole.replace(/^0+/, '')].forEach((digit, i, all) => {
      const place = all.length - 1 - i, unit = place % 4;
      if (digit === '0') zeros = true;
      else {
        if (zeros && out && saysZero) out += digits[0];
        zeros = false;
        const silent = digit === '1' && unit > 0 && (omitsOne || (unit === 1 && !out && style === 1));
        out += (silent ? '' : one(digit)) + (unit ? units[unit - 1] : '');
      }
      if (unit === 0 && place > 0 && all.slice(Math.max(0, i - 3), i + 1).some((d) => d !== '0'))
        out += powers[place / 4 - 1] ?? '';
    });
    return (out || digits[0]!) + (fraction ? `.${fraction.replace(/\d/g, one)}` : '');
  });
}
