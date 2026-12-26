// For which language of East Asia a font is made, by its name, and whether it has serifs: for the many that our tables do not
// have. A document in one of them would else be set in a font for Latin text, with letters of another only where it has none, and
// in lines that are a third too low.
import type { EastAsianScript } from './substitutes.ts';

// The first that fits counts. Names in ideographs that say nothing of Japan or Taiwan are Chinese ones of the mainland.
const NAMES: readonly (readonly [script: EastAsianScript, names: RegExp])[] = [
  ['Hans', /hiragino sans gb|冬青黑/],
  ['Hang', /[\uac00-\ud7a3]|batang|gulim|dotum|gungsuh|malgun|nanum|baekmuk|myungjo|myeong|apple ?(sd ?)?gothic|(cjk|sans|serif) kr\b|^source han \w+ k\b|^hy ?(sin|gothic|headline|graphic|gungso|post|tai|견|중)|^un ?(pilgi|graphic)\b|pretendard/],
  ['Hant', /[體標儷隸圓灣]|蘋方|細明|mingliu|jheng ?hei|dfkai|biaukai|^li(hei|song) |^apple li|(songti|heiti|kaiti|pingfang|cjk|sans|serif) (tc|hk|tw)\b|^source han \w+ (tw|hc)\b|^df(ming|hei)/],
  ['Jpan', /[\u3041-\u30ff]|明朝|教科書|小塚|mincho|^(ms|yu|ume|ipa|ipaex|takao|vl|biz ud) ?p? ?(ui )?gothic|^hg[ps]?-? ?(gothic|soei|sei|kyo|maru|gyo|創|教|正|行)|^hira(gino|kaku|min|maru)|^osaka|^kozuka|^koz(min|go)|meiryo|(cjk|sans|serif) jp\b|^source han (sans|serif)( jp?)?$/],
  ['Hans', /[\u3400-\u9fff]|^st(song|heiti|kaiti|fangsong|xihei|zhongsong|xingkai|liti|hupo|xinwei|caiyun)|simsun|simhei|ya ?hei|dengxian|^(songti|heiti|kaiti|fangsong|lisu|youyuan|pingfang)\b|(cjk|sans|serif) (sc|cn)\b|wenquanyi|^ar pl |droid sans fallback|^source han |^fz\w+(jw|gb1|fw)\b/],
];
const SANS = /gothic|ゴシック|角ゴ|丸ゴ|ポップ|고딕|굴림|돋움|헤드라인|[黑圆圓雅]|苹方|蘋方|等线|hei\b|heiti|yuan\b|sans|kaku|maru|osaka|meiryo|メイリオ|gulim|dotum|headline|pingfang|dengxian|hupo|pretendard/;

const usual = (family: string): string => family.normalize('NFKC').trim().replace(/^@/, '').toLowerCase();

export const scriptOfName = (family: string): EastAsianScript | undefined => {
  const name = usual(family);
  return NAMES.find(([, names]) => names.test(name))?.[0];
};
export const isSansByName = (family: string): boolean => SANS.test(usual(family));
