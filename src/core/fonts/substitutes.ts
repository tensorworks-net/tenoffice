// What to use for a font that a document names and that is not here. First come fonts with the same widths, then ones
// that look alike, then whatever there is of its kind.
import { entryOf } from '../entries.ts';
import type { DocumentFonts } from './document-fonts.ts';
import { isSansByName, scriptOfName } from './east-asian.ts';

export type FontKind = 'sans' | 'serif' | 'mono' | 'script' | 'symbol';

// What a document says about a font besides its name. document-fonts.ts finds it out.
export interface FontHint {
  readonly alternatives?: readonly string[];
  readonly kind?: FontKind;
  readonly script?: EastAsianScript;       // that it was made for
  readonly instead?: string;               // if nobody knows it: goes before that for all fonts
}
export type EastAsianScript = 'Jpan' | 'Hang' | 'Hans' | 'Hant';

export interface SubstituteOptions {
  readonly hints?: ReadonlyMap<string, FontHint>;                    // by family, in small letters
  readonly instead?: string;                                         // of a font that nobody knows and that is for no script or symbols
  readonly substitutes?: Readonly<Record<string, readonly string[]>>; // to look at before our own table, by family in small letters
}

// Other names of the same font: what Windows has for them, and the names they have in their own language.
const SAME: Readonly<Record<string, string>> = Object.fromEntries(Object.entries({
  Arial: 'ArialMT, Helvetica, Helv, Helvetica Neue, Arial Unicode MS, Albany, Albany AMT, Arial CE, Arial Cyr, Arial Greek, Arial TUR, Swiss', 'Arial Narrow': 'Helvetica Narrow',
  'Times New Roman': 'TimesNewRomanPSMT, Times, CG Times, Tms Rmn, Thorndale, Thorndale AMT, Times New Roman CE, Times New Roman Cyr, Times New Roman Greek, Times New Roman TUR, Roman',
  'Courier New': 'Courier, CourierNewPSMT, Cumberland, Cumberland AMT, Courier New CE, Courier New Cyr',
  'Microsoft Sans Serif': 'MS Sans Serif, MS Shell Dlg', Tahoma: 'MS Shell Dlg 2, System',
  'Palatino Linotype': 'Palatino', 'Century Gothic': 'ITC Avant Garde Gothic, AvantGarde',
  'Bookman Old Style': 'ITC Bookman, Bookman', 'Century Schoolbook': 'New Century Schoolbook',
  'Monotype Corsiva': 'ITC Zapf Chancery, Zapf Chancery', 'Zapf Dingbats': 'ITC Zapf Dingbats, Monotype Sorts',
  'Lucida Sans Unicode': 'Lucida Grande', Symbol: 'SymbolMT', 'Gill Sans MT': 'Gill Sans', 'Tw Cen MT': 'Futura',
  'MS Gothic': 'ＭＳ ゴシック', 'MS PGothic': 'ＭＳ Ｐゴシック', 'MS Mincho': 'ＭＳ 明朝', 'MS PMincho': 'ＭＳ Ｐ明朝',
  'Yu Gothic': '游ゴシック, 游ゴシック Medium, Yu Gothic Medium', 'Yu Gothic Light': '游ゴシック Light', 'Yu Mincho': '游明朝',
  Meiryo: 'メイリオ', SimSun: '宋体, NSimSun, 新宋体, SimSun-ExtB', SimHei: '黑体', FangSong: '仿宋, FangSong_GB2312, 仿宋_GB2312',
  KaiTi: '楷体, KaiTi_GB2312, 楷体_GB2312', DengXian: '等线, DengXian Light, 等线 Light', 'Microsoft YaHei': '微软雅黑, Microsoft YaHei UI',
  PMingLiU: '新細明體', MingLiU: '細明體', 'DFKai-SB': '標楷體', 'Microsoft JhengHei': '微軟正黑體', 'Malgun Gothic': '맑은 고딕',
  Batang: '바탕, BatangChe, 바탕체', Gulim: '굴림, GulimChe, 굴림체', Dotum: '돋움, DotumChe, 돋움체', Gungsuh: '궁서',
}).flatMap(([name, others]) => others.split(', ').map((other) => [other.toLowerCase(), name])));

const SONG = 'Noto Serif CJK SC, Noto Serif SC, Source Han Serif SC, Songti SC, STSong',
  HEI = 'Noto Sans CJK SC, Noto Sans SC, Source Han Sans SC, PingFang SC, Microsoft YaHei';
const MING = 'Noto Serif CJK TC, Noto Serif TC, Songti TC', JHENG = 'Noto Sans CJK TC, Noto Sans TC, PingFang TC',
  MINCHO = 'Noto Serif CJK JP, Noto Serif JP, Hiragino Mincho ProN, Yu Mincho, MS Mincho';
const GOTHIC = 'Noto Sans CJK JP, Noto Sans JP, Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo',
  MYEONGJO = 'Noto Serif CJK KR, Noto Serif KR, AppleMyungjo', GODIK = 'Noto Sans CJK KR, Noto Sans KR, Apple SD Gothic Neo';
const ARIMO = 'Arial, Liberation Sans, Arimo, Helvetica, Nimbus Sans',
  NARROW = 'Arial Narrow, Liberation Sans Narrow, Nimbus Sans Narrow, TeX Gyre Heros Cn, Open Sans Condensed, Roboto Condensed',
  DEVANAGARI = 'Noto Sans Devanagari, Kohinoor Devanagari';
const TINOS = 'Times New Roman, Liberation Serif, Tinos, Times, Nimbus Roman',
  COUSINE = 'Courier New, Liberation Mono, Cousine, Courier, Nimbus Mono PS', THAI = 'Noto Sans Thai, Thonburi',
  NASKH = 'Noto Naskh Arabic, Amiri, Noto Sans Arabic';
const GARAMOND = 'EB Garamond, Garamond, Apple Garamond, Adobe Garamond Pro', FRANKLIN = 'Libre Franklin, Source Sans 3',
  HAND = 'Comic Relief, Comic Neue, Comic Sans MS', CARLITO = 'Carlito, Calibri, Lato', GEORGIA = 'Gelasio, Georgia',
  SOURCE_SANS = 'Source Sans 3, Source Sans Pro, Carlito, Calibri'; // letters as high as those of Aptos, Corbel and Franklin Gothic: tools/fonts/stand-ins.ts

const TABLE: Readonly<Record<string, string>> = {
  Calibri: CARLITO, 'Calibri Light': `Calibri Light, ${CARLITO}`, Cambria: 'Caladea, Cambria',
  'Cambria Math': 'STIX Two Math, XITS Math, Latin Modern Math, Cambria, Caladea', Arial: ARIMO, 'Arial Narrow': NARROW,
  'Times New Roman': TINOS, 'Courier New': COUSINE, Arimo: ARIMO, Tinos: TINOS, Cousine: COUSINE, 'Liberation Sans Narrow': NARROW,
  'Nimbus Sans L': ARIMO, 'Nimbus Roman No9 L': TINOS, 'Nimbus Mono L': COUSINE, 'DejaVu Sans Condensed': 'DejaVu Sans', 'DejaVu Serif Condensed': 'DejaVu Serif',
  Georgia: GEORGIA, 'Segoe UI': 'Selawik, Open Sans, Noto Sans', 'Segoe UI Light': 'Selawik Light, Selawik',
  'Segoe UI Semilight': 'Selawik Semilight, Selawik Light, Selawik', 'Segoe UI Semibold': 'Selawik Semibold, Selawik',
  'Segoe UI Black': 'Open Sans Extrabold, Selawik',
  'Segoe UI Historic': 'Selawik', 'Segoe UI Emoji': 'Apple Color Emoji, Noto Color Emoji',
  'Segoe UI Symbol': 'Noto Sans Symbols2, Noto Sans Symbols 2, Noto Sans Symbols, Apple Symbols',
  'Apple Color Emoji': 'Segoe UI Emoji, Noto Color Emoji', 'Segoe Print': HAND, 'Segoe Script': 'Z003, TeX Gyre Chorus',
  Aptos: `${SOURCE_SANS}, Selawik, Segoe UI, Open Sans`, 'Aptos Display': `${SOURCE_SANS}, Selawik, Segoe UI, Open Sans`,
  'Aptos Light': `Source Sans 3 Light, ${SOURCE_SANS}`, 'Aptos SemiBold': `Source Sans 3 Semibold, ${SOURCE_SANS}`,
  'Aptos Narrow': `Aptos, ${SOURCE_SANS}, ${NARROW}`, 'Aptos Serif': TINOS, 'Aptos Mono': `Source Code Pro, Consolas, ${COUSINE}`,
  Verdana: 'DejaVu Sans, Bitstream Vera Sans, Tahoma', Tahoma: 'Tahoma, DejaVu Sans, Verdana',
  'Microsoft Sans Serif': `${ARIMO}, Tahoma`, 'Trebuchet MS': 'Lato, Fira Sans, Open Sans', Candara: CARLITO, Corbel: `${SOURCE_SANS}, Lato`,
  Constantia: `P052, TeX Gyre Pagella, Palatino Linotype, Palatino, ${GEORGIA}`, 'Arial Black': 'Lato Black, Arial, Liberation Sans', Bahnschrift: 'DIN Alternate, Roboto',
  Consolas: 'Inconsolata, Source Code Pro, Menlo, DejaVu Sans Mono', 'Lucida Console': 'DejaVu Sans Mono, Menlo, Monaco',
  'Lucida Sans Typewriter': 'DejaVu Sans Mono, Menlo', 'Cascadia Code': 'Source Code Pro, Consolas, Menlo',
  'Cascadia Mono': 'Source Code Pro, Consolas, Menlo', Menlo: 'DejaVu Sans Mono, Consolas', Monaco: 'DejaVu Sans Mono, Consolas',
  'Comic Sans MS': HAND, Univers: ARIMO, 'CG Omega': CARLITO, 'Century Gothic': 'URW Gothic, TeX Gyre Adventor, Montserrat, Futura',
  'Tw Cen MT': 'URW Gothic, TeX Gyre Adventor, Futura',
  'Book Antiqua': 'P052, TeX Gyre Pagella, Palatino Linotype, Palatino', 'Palatino Linotype': 'P052, TeX Gyre Pagella, Palatino, Book Antiqua',
  'Bookman Old Style': 'URW Bookman, TeX Gyre Bonum', 'Century Schoolbook': 'C059, TeX Gyre Schola', Century: 'C059, TeX Gyre Schola, Century Schoolbook',
  'Monotype Corsiva': 'Z003, TeX Gyre Chorus, Apple Chancery', 'Agency FB': 'Agdasima', 'Baskerville Old Face': 'Bacasime Antique, Baskerville',
  'Berlin Sans FB': 'Belanosima', 'Cooper Black': 'Caprasimo', Elephant: 'Abril Fatface, Source Serif 4 Black', Castellar: 'Cinzel, Trajan Pro, Times New Roman, Liberation Serif', 'Lucida Sans Unicode': 'Lunasima, Lucida Grande',
  'Lucida Sans': 'Lunasima, Lucida Grande', 'Lucida Handwriting': 'Lumanosimo', 'Lucida Calligraphy': 'Lugrasimo',
  'Lucida Bright': GEORGIA, 'Franklin Gothic Book': `${SOURCE_SANS}, Libre Franklin`, 'Franklin Gothic Medium': `Libre Franklin Medium, ${FRANKLIN}`,
  'Franklin Gothic Demi': `Libre Franklin SemiBold, ${FRANKLIN}`, 'Franklin Gothic Medium Cond': NARROW,
  'Gill Sans MT': `Gill Sans, ${SOURCE_SANS}, Lato`, Optima: 'Lato', Rockwell: 'Caladea', Impact: 'Anton', Haettenschweiler: 'Anton, Impact',
  Garamond: GARAMOND, 'Adobe Garamond Pro': GARAMOND, Perpetua: GARAMOND, 'Goudy Old Style': GARAMOND, 'Californian FB': GARAMOND,
  Centaur: GARAMOND, 'Bell MT': GEORGIA, 'Bodoni MT': `Bodoni 72, ${GEORGIA}`, 'Bradley Hand ITC': HAND, 'Kristen ITC': HAND,
  'Ink Free': HAND, Excalifont: `Virgil, ${HAND}`, Virgil: `Excalifont, ${HAND}`, Cascadia: 'Cascadia Code, Cascadia Mono, Source Code Pro, Consolas, Menlo', 'Comic Shanns': `Comic Mono, Source Code Pro, ${COUSINE}`,
  Nunito: `Nunito Sans, ${SOURCE_SANS}, Lato`, Assistant: SOURCE_SANS, 'Lilita One': 'Belanosima, Lato Black, Arial Black',
  'Myriad Pro': 'Source Sans 3, Source Sans Pro', 'Source Sans Pro': 'Source Sans 3', 'Source Serif Pro': 'Source Serif 4',
  'Minion Pro': 'Source Serif 4', 'Droid Sans': 'Open Sans, Noto Sans', 'Droid Serif': 'Noto Serif',
  'Bitstream Vera Sans': 'DejaVu Sans', 'Bitstream Vera Serif': 'DejaVu Serif', 'Bitstream Vera Sans Mono': 'DejaVu Sans Mono',
  'Linux Libertine': 'Linux Libertine G, Linux Libertine O', 'Linux Biolinum': 'Linux Biolinum G, Linux Biolinum O',
  'Zapf Dingbats': 'D050000L, Noto Sans Symbols2, DejaVu Sans', Symbol: 'OpenSymbol, Standard Symbols PS', Wingdings: 'OpenSymbol, Noto Sans Symbols2',
  'Wingdings 2': 'OpenSymbol, Noto Sans Symbols2', 'Wingdings 3': 'OpenSymbol, Noto Sans Symbols2',
  Webdings: 'OpenSymbol, Noto Sans Symbols2', StarSymbol: 'OpenSymbol',
  SimSun: SONG, FangSong: `STFangsong, ${SONG}`, KaiTi: `Kaiti SC, STKaiti, ${SONG}`, STSong: SONG, SimHei: HEI,
  'Microsoft YaHei': HEI, DengXian: HEI, 'PingFang SC': HEI, MingLiU: MING, PMingLiU: MING,
  'DFKai-SB': `Kaiti TC, BiauKai, ${MING}`, 'Microsoft JhengHei': JHENG, 'PingFang TC': JHENG,
  'MS Gothic': `IPAGothic, ${GOTHIC}`, 'MS PGothic': `IPAPGothic, ${GOTHIC}`, 'MS UI Gothic': `IPAPGothic, ${GOTHIC}`,
  'MS Mincho': `IPAMincho, ${MINCHO}`, 'MS PMincho': `IPAPMincho, ${MINCHO}`, 'Yu Gothic': GOTHIC, 'Yu Gothic UI': GOTHIC,
  'Yu Gothic Light': GOTHIC, 'Yu Mincho': MINCHO, Meiryo: GOTHIC, 'Meiryo UI': GOTHIC,
  'Hiragino Kaku Gothic Pro': GOTHIC, 'Hiragino Mincho Pro': MINCHO, 'Malgun Gothic': GODIK, Gulim: GODIK, Dotum: GODIK,
  Batang: MYEONGJO, Gungsuh: MYEONGJO,
  'Traditional Arabic': `Amiri, ${NASKH}`, 'Arabic Typesetting': `Amiri, ${NASKH}`, 'Simplified Arabic': NASKH,
  'Sakkal Majalla': NASKH, 'Arabic Transparent': ARIMO, 'Urdu Typesetting': `Noto Nastaliq Urdu, ${NASKH}`,
  David: 'David CLM, David Libre, Noto Serif Hebrew', Miriam: 'Miriam CLM, Miriam Libre, Noto Sans Hebrew',
  'Miriam Fixed': 'Miriam Mono CLM', FrankRuehl: 'Frank Ruehl CLM, Frank Ruhl Hofshi, Noto Serif Hebrew', Gisha: 'Noto Sans Hebrew',
  Aharoni: 'Noto Sans Hebrew', Narkisim: 'Noto Serif Hebrew',
  Mangal: DEVANAGARI, 'Nirmala UI': DEVANAGARI, Utsaah: DEVANAGARI, Kokila: `Noto Serif Devanagari, ${DEVANAGARI}`,
  Aparajita: `Noto Serif Devanagari, ${DEVANAGARI}`, Vrinda: 'Noto Sans Bengali', Shruti: 'Noto Sans Gujarati',
  Raavi: 'Noto Sans Gurmukhi', Tunga: 'Noto Sans Kannada', Kartika: 'Noto Sans Malayalam',
  Kalinga: 'Noto Sans Oriya', Latha: 'Noto Sans Tamil', Gautami: 'Noto Sans Telugu', 'Iskoola Pota': 'Noto Sans Sinhala',
  'Angsana New': `Noto Serif Thai, ${THAI}`, AngsanaUPC: `Noto Serif Thai, ${THAI}`, 'Browallia New': THAI, 'Cordia New': THAI,
  CordiaUPC: THAI, 'TH Sarabun New': THAI, 'TH SarabunPSK': THAI, Leelawadee: THAI, 'Leelawadee UI': THAI,
  DaunPenh: 'Noto Serif Khmer, Noto Sans Khmer', MoolBoran: 'Noto Serif Khmer, Noto Sans Khmer', 'Khmer UI': 'Noto Sans Khmer',
  DokChampa: 'Noto Sans Lao', 'Lao UI': 'Noto Sans Lao', 'Myanmar Text': 'Noto Sans Myanmar',
  'Microsoft Himalaya': 'Noto Serif Tibetan', Nyala: 'Noto Sans Ethiopic', Ebrima: 'Noto Sans Ethiopic',
  Sylfaen: 'Noto Serif Georgian',
  'Mongolian Baiti': 'Noto Sans Mongolian', 'MV Boli': 'Noto Sans Thaana', 'Estrangelo Edessa': 'Noto Sans Syriac',
  Gadugi: 'Noto Sans Cherokee', 'Plantagenet Cherokee': 'Noto Sans Cherokee', Euphemia: 'Noto Sans Canadian Aboriginal',
};
const BY_NAME: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(TABLE).map(([name, others]) => [
  name.toLowerCase(), others.split(', '),
]));

// Those of our table that come neither with Windows nor with Office.
const ELSEWHERE = new Set(`Arimo, Tinos, Cousine, Liberation Sans Narrow, Nimbus Sans L, Nimbus Roman No9 L, Nimbus Mono L,
DejaVu Sans Condensed, DejaVu Serif Condensed, Apple Color Emoji, Menlo, Monaco, Optima, Adobe Garamond Pro, Myriad Pro, Source Sans Pro,
Source Serif Pro, Minion Pro, Droid Sans, Droid Serif, Bitstream Vera Sans, Bitstream Vera Serif, Bitstream Vera Sans Mono,
Linux Libertine, Linux Biolinum, Zapf Dingbats, StarSymbol, STSong, PingFang SC, PingFang TC, Hiragino Kaku Gothic Pro,
Hiragino Mincho Pro, TH Sarabun New, TH SarabunPSK, Excalifont, Virgil, Cascadia, Comic Shanns, Nunito, Assistant, Lilita One`.toLowerCase().split(/,\s/));
const hasOffice = (name: string): boolean => BY_NAME.has(name) && !ELSEWHERE.has(name);

// The font that Office takes because the document names it beside one that is not there. It goes before all that we think is like that
// one (Word 2021: "Gill Sans" with the alternative Segoe UI is Segoe UI, though Gill Sans MT is there).
const namedInstead = (family: string, hint: FontHint | undefined): string | undefined =>
  (hasOffice(plain(family)) ? undefined : hint?.alternatives?.find((name) => hasOffice(canonicalName(name))));

const OF_KIND: Readonly<Record<FontKind, readonly string[]>> = {
  sans: `${ARIMO}, DejaVu Sans, Noto Sans, Roboto`.split(', '), serif: `${TINOS}, DejaVu Serif, Noto Serif`.split(', '),
  mono: `${COUSINE}, DejaVu Sans Mono, Menlo, Consolas`.split(', '),
  script: `Comic Neue, Comic Sans MS, Z003, TeX Gyre Chorus, ${ARIMO}`.split(', '),
  symbol: 'OpenSymbol, Segoe UI Symbol, Noto Sans Symbols2, Apple Symbols, DejaVu Sans'.split(', '),
};

// What Windows takes for a font of East Asia that is not there: the characters it is for count for more than its look, so
// that its Latin letters are of that font as well. (LibreOffice takes them from one for Latin text.)
const OF_SCRIPT: Readonly<Record<EastAsianScript, Readonly<Record<'sans' | 'serif', readonly [name: string, others: string]>>>> = {
  Jpan: { sans: ['MS Gothic', GOTHIC], serif: ['MS Mincho', MINCHO] }, Hang: { sans: ['Dotum', GODIK], serif: ['Batang', MYEONGJO] },
  Hans: { sans: ['SimHei', HEI], serif: ['SimSun', SONG] }, Hant: { sans: ['Microsoft JhengHei', JHENG], serif: ['PMingLiU', MING] },
};
// The heaviest of a kind, for names that say so.
const HEAVY_NAMES = /black|heavy|(ultra|extra) ?bold/i;
const OF_HEAVY: Partial<Record<FontKind, readonly string[]>> = {
  sans: ['Lato Black', 'Arial Black', 'Roboto Black', 'Open Sans Extrabold'], serif: ['Source Serif 4 Black', 'Abril Fatface', 'Noto Serif Black'],
};

function forScript(family: string, { script, kind }: FontHint): readonly [name: string, others: string] | undefined {
  return script && OF_SCRIPT[script][kind === 'sans' || (!kind && isSansByName(family)) ? 'sans' : 'serif'];
}

const SERIF_NAMES = /roman|serif|garamond|georgia|times|bodoni|baskerville|caslon|century|bookman|book antiqua|schoolbook|palatino|minion|didot|mincho|明朝|song|宋|ming|batang|바탕|antiqua|slab|rockwell/i;
const MONO_NAMES = /mono|courier|console|consolas|code|typewriter|terminal|fixed/i,
  SCRIPT_NAMES = /script|hand|brush|chancery|calligraph/i, SANS_NAMES = /sans|gothic|grot(?!to)/i;

// The kind of a font that nobody knows, by its name.
export function kindByName(name: string): FontKind {
  if (MONO_NAMES.test(name)) return 'mono';
  if (scriptOfName(name)) return isSansByName(name) ? 'sans' : 'serif';
  if (SANS_NAMES.test(name)) return 'sans';
  if (SCRIPT_NAMES.test(name)) return 'script';
  return SERIF_NAMES.test(name) ? 'serif' : 'sans';
}

// The kind by the ten numbers of PANOSE, which documents carry for this purpose. Undefined if they do not say.
export function kindByPanose(panose: readonly number[]): FontKind | undefined {
  const [family = 0, serif = 0, , proportion = 0] = panose;
  if (family === 3) return 'script';
  if (family === 5) return 'symbol';
  if (family !== 2) return undefined;
  if (proportion === 9) return 'mono';
  return serif >= 11 && serif <= 15 ? 'sans' : serif >= 2 ? 'serif' : undefined;
}

// The usual name of a font that goes by several, in small letters.
export const canonicalName = (family: string): string => {
  const name = plain(family);
  return (entryOf(SAME, name) ?? name).toLowerCase();
};

// Whether what `Fonts.resolve` gave for a family is the font itself: by its name, or as the one that came in the document,
// whose name has a mark behind (document-fonts.ts).
export const isItself = (family: string, resolved: string): boolean =>
  resolved === family || (resolved.startsWith(family) && /^ [\da-f]{8}$/.test(resolved.slice(family.length)));

// Names of vertical fonts have an @ before them.
export const plain = (family: string): string => family.trim().replace(/^@/, '').toLowerCase();

// What programs write for a font: several in a row ('Arial;Helvetica'), with a remark ('Arial (Body CS)') or features of
// the font ('Linux Libertine G:smcp', in LibreOffice), with the style
// ('Arial Bold', 'MyriadPro-Regular') and without the spaces.
const REMARK = /\s*[(（:].*$/,
  STYLES = /(?:[\s-]+(?:regular|normal|medium|light|thin|(?:semi|extra|ultra)?bold|demi|black|heavy|italic|oblique)+)+$/i;
const LONGEST = 200;                                        // characters: nobody calls a font more than that
const together = (name: string): string => name.toLowerCase().replace(/[\s-]/g, '');
let apart: ReadonlyMap<string, string> | undefined;          // 'opensans' → 'Open Sans', for all that our tables know

function* writtenNames(family: string): Generator<string> {
  apart ??= new Map([...Object.keys(SAME), ...Object.values(SAME), ...Object.entries(TABLE)
    .flatMap(([name, others]) => [...others.split(', '), name])].map((name) => [together(name), name]));
  for (const one of family.length > LONGEST ? [] : family.split(/[;,]/)) {
    const name = one.trim().replace(/^@/, '').replace(REMARK, ''), base = name.replace(STYLES, '');
    for (const each of new Set([name, apart.get(together(name)) ?? '', base, apart.get(together(base)) ?? ''])) {
      if (each) yield each;
    }
  }
}

// A font itself, and those that are meant to stand in for it.
function alike(family: string, { substitutes }: SubstituteOptions): string[] {
  return [family.trim().replace(/^@/, ''), ...[family, ...writtenNames(family)].flatMap((each) => {
    const name = plain(each), usual = canonicalName(each);
    return [...(entryOf(substitutes, name) ?? []), each.trim().replace(/^@/, ''), ...(usual !== name ? [entryOf(SAME, name)!] : []),
      ...(BY_NAME.get(usual) ?? BY_NAME.get(name) ?? [])];
  })];
}

// What the application takes for a font that nobody knows.
function insteadOf(family: string, { hints, instead }: SubstituteOptions): string | undefined {
  const { script, kind, instead: own = instead } = hints?.get(plain(family)) ?? {};
  return script || scriptOfName(family) || kind === 'symbol' || BY_NAME.has(canonicalName(family)) ? undefined : own;
}

// Families to try for one that a document names, the best first. The first is the font itself.
export function candidates(family: string, options: SubstituteOptions = {}): string[] {
  const hint = options.hints?.get(plain(family)) ?? {}, { alternatives = [], kind: said } = hint, [usual, others] = forScript(family, hint) ?? [];
  const listed = BY_NAME.get(canonicalName(family)) ?? BY_NAME.get(plain(family));
  const kind = said ?? kindByName(listed?.join() ?? family), script = usual || listed ? undefined : scriptOfName(family), named = namedInstead(family, hint), instead = insteadOf(family, options);
  return [...new Set([...(named ? [family, ...alike(named, options)] : []), ...alike(family, options), ...alternatives.flatMap((name) => alike(name, options)),
    ...(usual ? alike(usual, options) : []), ...(others?.split(', ') ?? []),
    ...(script ? OF_SCRIPT[script][kind === 'sans' ? 'sans' : 'serif'][1].split(', ') : []),
    ...(instead ? alike(instead, options) : []),
    ...((HEAVY_NAMES.test(family) && OF_HEAVY[kind]) || []), ...OF_KIND[kind]])];
}

interface Choice {
  readonly family: string;
  readonly by: 'name' | 'table' | 'guess'; // it is the font itself, one meant to stand in for it, or any of its kind
  readonly own: boolean;                   // because of what the document says
}

// Decides which of the families there are is used for one that a document names.
export class Substitutes {
  private readonly isThere: (family: string) => boolean;
  private readonly options: SubstituteOptions;
  private readonly known = new Map<string, Choice>();
  private readonly shared: Substitutes | undefined;
  private readonly document: DocumentFonts | undefined;

  constructor(
    isThere: (family: string) => boolean, options: SubstituteOptions = {}, shared?: Substitutes, document?: DocumentFonts,
  ) {
    this.isThere = isThere;
    this.options = options;
    this.shared = shared;
    this.document = document;
  }

  readonly resolve = (family: string): string => this.choose(family).family;

  isItself(family: string): boolean { return this.choose(family).by === 'name'; }

  // Whether what the document says about a font changes anything: if not, all is as in the fonts for every document.
  isOwn(family: string): boolean { return this.choose(family).own; }

  kindOf(family: string): FontKind {
    return (this.document?.hints ?? this.options.hints)?.get(plain(family))?.kind ?? kindByName(family);
  }

  // The font whose measures text is to have, in small letters: what Office would take, though it is not here.
  measuredAs(family: string): string {
    const { by, own } = this.choose(family);
    const usual = canonicalName([family, ...writtenNames(family)].find((name) => hasOffice(canonicalName(name))) ?? family);
    if (!own) return usual;
    const hint = this.document!.hints.get(plain(family)), named = namedInstead(family, hint) ?? (by === 'guess' ? insteadOf(family, this.document!) : undefined);
    return canonicalName(named ?? (by === 'guess' && hint && !hint.alternatives ? forScript(family, hint)?.[0] : undefined) ?? usual);
  }

  private choose(family: string): Choice {
    let choice = this.known.get(family);
    if (!choice) {
      this.known.set(family, (choice = this.shared ? this.withDocument(family, this.shared) : this.find(family, this.options)));
    }
    return choice;
  }

  private find(family: string, options: SubstituteOptions): Choice {
    const found = candidates(family, options).find(this.isThere);
    if (found === undefined) return { family, by: 'guess', own: false };
    const by = [plain(family), canonicalName(family)].includes(found.toLowerCase()) ? 'name'
      : alike(family, options).includes(found) ? 'table' : 'guess';
    return { family: found, by, own: false };
  }

  // A font that is here goes before the one in the document, and that before others. Our table knows better than a hint
  // what is as wide.
  private withDocument(family: string, shared: Substitutes): Choice {
    const usual = shared.choose(family), { hints, embedded, instead } = this.document!, name = plain(family);
    if (usual.by === 'name') return usual;
    const own = embedded.get(name)?.[0]?.family;
    if (own !== undefined && this.isThere(own)) return { family: own, by: 'name', own: true };
    return (usual.by === 'table' && !namedInstead(family, hints.get(name))) || !(hints.has(name) || instead) ? usual : { ...shared.find(family, { ...this.options, hints, ...(instead && { instead }) }), own: true };
  }
}
