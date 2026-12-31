import { describe, expect, test } from 'vitest';
import { provideAll } from './all-extras.ts';
import { fallbackFamilies } from './fallbacks.ts';
import { EAST_ASIAN_GAP, scaled } from './file-fonts.ts';
import { fontExtent } from '../text/layout/height.ts';
import { officeFont } from './office-fonts.ts';
import { candidates, canonicalName, type FontHint, kindByName, kindByPanose, Substitutes } from './substitutes.ts';

const LINUX = ['Carlito', 'Caladea', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'Gelasio', 'Selawik',
  'Noto Serif CJK JP', 'Noto Sans CJK SC', 'OpenSymbol', 'Open Sans', 'Source Sans 3', 'Comic Neue'];
const on = (families: readonly string[]) =>
  new Substitutes((name) => families.some((family) => family.toLowerCase() === name.toLowerCase())).resolve;

describe('substitutes', () => {
  test.each([
    ['Calibri', 'Carlito'], ['cambria', 'Caladea'], ['Arial', 'Liberation Sans'], ['Helvetica', 'Liberation Sans'],
    ['Times New Roman', 'Liberation Serif'], ['Courier', 'Liberation Mono'], ['Georgia', 'Gelasio'],
    ['Segoe UI', 'Selawik'], ['Aptos', 'Source Sans 3'], ['ＭＳ 明朝', 'Noto Serif CJK JP'], ['@MS Mincho', 'Noto Serif CJK JP'],
    ['微软雅黑', 'Noto Sans CJK SC'], ['Wingdings', 'OpenSymbol'], ['Comic Sans MS', 'Comic Neue'],
    ['Some Mono Font', 'Liberation Mono'], ['Whatever Serif', 'Liberation Serif'], ['Whatever', 'Liberation Sans'],
    ['Whatever Sans Serif', 'Liberation Sans'],
    // as programs write them
    ['Arial Bold', 'Liberation Sans'], ['Times New Roman (正文 CS 字体)', 'Liberation Serif'], ['OpenSans-Regular', 'Open Sans'],
    ['TimesNewRoman', 'Liberation Serif'], ['CG Times', 'Liberation Serif'], ['Univers', 'Liberation Sans'], ['Unheard Of;Courier New', 'Liberation Mono'], ['CALIBRI-BoldItalic', 'Carlito'],
    ['Noto Sans CJK SC Regular', 'Noto Sans CJK SC'], ['Times New Roman', 'Liberation Serif'], ['Light', 'Liberation Sans'],
    ['Calibri:palt&kern', 'Carlito'],
  ])('%s: %s', (family, expected) => expect(on(LINUX)(family)).toBe(expected));
  test('the one whose letters are as wide goes first', () => expect(on(['Comic Neue', 'Comic Relief'])('Comic Sans MS')).toBe('Comic Relief'));
  test('a font that is there is itself', () => expect(on(['Calibri', 'Carlito'])('Calibri')).toBe('Calibri'));
  test('and one of which nothing is there too', () => expect(on([])('Calibri')).toBe('Calibri'));
  test('what a document says of a font goes before a guess by its name', () => {
    const hints = new Map([['foo', { kind: 'serif', alternatives: ['Bar'] } as const]]);
    expect(candidates('Foo', { hints }).slice(0, 2)).toEqual(['Foo', 'Bar']);
    expect(candidates('Foo', { hints })).toContain('Liberation Serif');
    expect(candidates('Foo', { substitutes: { foo: ['Mine'] }, hints })[1]).toBe('Mine');
  });
  test('an alternative that is not there either has its own substitutes tried', () => {
    const hints = new Map([['foundry form sans', { alternatives: ['Bell MT'], kind: 'sans' } as const]]);
    expect(candidates('Foundry Form Sans', { hints }).slice(0, 3)).toEqual(['Foundry Form Sans', 'Bell MT', 'Gelasio']);
  });
  test('a font of East Asia that nobody knows gets one for its language', () => {
    const hints = new Map<string, FontHint>([['方正小标宋', { script: 'Hans', kind: 'serif' }], ['hy견고딕', { script: 'Hang' }]]);
    expect(candidates('方正小标宋', { hints }).slice(1, 3)).toEqual(['SimSun', 'Noto Serif CJK SC']);
    expect(candidates('HY견고딕', { hints }).find((name) => name.startsWith('Noto'))).toBe('Noto Sans CJK KR');
  });
  test('also if the document says nothing of it, by its name', () => {
    const all = ['Noto Sans CJK SC', 'Noto Serif CJK SC', 'Noto Sans CJK TC', 'Noto Serif CJK TC', 'Noto Sans CJK JP', 'Noto Serif CJK JP', 'Noto Sans CJK KR', 'Noto Serif CJK KR'];
    const short = (family: string) => on([...LINUX, ...all])(family).replace(/^Noto (\w+) CJK /, '$1 ');
    const expected = {
      'Serif SC': '华文宋体, STZhongsong, 方正小标宋简体, 楷体_GB2312, STKaiti, 隶书, Songti SC, AR PL UMing CN, 思源宋体',
      'Sans SC': '华文细黑, STHeiti, 幼圆, Heiti SC, PingFang SC, 苹方-简, WenQuanYi Micro Hei, 文泉驿微米黑, Noto Sans SC, Droid Sans Fallback, Hiragino Sans GB',
      'Serif TC': '標楷體, LiSong Pro, BiauKai, 華康儷宋', 'Sans TC': 'Heiti TC, LiHei Pro, 微軟正黑體, Apple LiGothic',
      'Serif JP': 'HiraMinPro-W3, ヒラギノ明朝 Pro W3, HG Mincho Light J, HG明朝B, IPAMincho, Kozuka Mincho Pro R, HG教科書体',
      'Sans JP': 'HiraKakuPro-W3, ヒラギノ角ゴ Pro W3, ヒラギノ丸ゴ Pro W4, Osaka, HGPｺﾞｼｯｸE, HG創英角ﾎﾟｯﾌﾟ体, TakaoGothic, VL Gothic, Hiragino Sans',
      'Serif KR': 'AppleMyungjo, NanumMyeongjo, 함초롬바탕, HYSinMyeongJo-Medium, 휴먼명조', 'Sans KR': 'NanumGothic, 나눔고딕, 새굴림, HY헤드라인M, Apple SD Gothic Neo',
      'Liberation Sans': 'Letter Gothic, News Gothic MT', // not of East Asia
    };
    for (const [font, names] of Object.entries(expected)) for (const name of names.split(', ')) expect([name, short(name)]).toEqual([name, font]);
  });
  test('kinds', () => {
    expect(kindByName('DejaVu Sans Mono')).toBe('mono');
    expect(kindByPanose([2, 2, 6, 3, 5, 4, 5, 2, 3, 4])).toBe('serif');
    expect(kindByPanose([2, 11, 6, 4, 2, 2, 2, 2, 2, 4])).toBe('sans');
    expect(kindByPanose([2, 7, 3, 9, 2, 2, 5, 2, 4, 4])).toBe('mono');
    expect(kindByPanose([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeUndefined();
  });
  test('no name is taken for something every object has', () => {
    expect(canonicalName('constructor')).toBe('constructor');
    expect(candidates('toString')[0]).toBe('toString');
    expect(officeFont({ family: 'constructor' })).toBeUndefined();
  });
});

describe('where to look for characters', () => {
  const first = (char: string, kind?: 'serif' | 'sans', family?: string) => fallbackFamilies(char.codePointAt(0)!, kind, family)[0];
  test('by script and kind', () => {
    expect([first('か'), first('か', 'serif'), first('한'), first('ש'), first('😀')]).toEqual(['Noto Sans CJK JP', 'Noto Serif CJK JP',
      'Noto Sans CJK KR', 'Noto Sans Hebrew', 'Noto Color Emoji']);
  });
  test('characters that East Asian languages share go by the font they were to be in', () => {
    expect([first('天'), first('天', 'sans', 'MS Gothic'), first('天', 'serif', 'Batang'),
      first('天', 'serif', 'PMingLiU')]).toEqual(['Noto Sans CJK SC', 'Noto Sans CJK JP', 'Noto Serif CJK KR', 'Noto Serif CJK TC']);
    expect([first('한', 'sans', 'MS Gothic'), first('か', 'serif', 'Batang')]).toEqual(['Noto Sans CJK KR', 'Noto Serif CJK JP']); // those that they do not share
  });
  test('what a font has for private use is not looked for in another, but for the signs of symbol fonts', () => { // tdf130314.docx
    expect([first('\ue225'), first('\uf8ff'), first('\u{f0001}'), first('\uf0a7')]).toEqual([undefined, undefined, undefined, 'Segoe UI Symbol']);
  });
  test('Arabic is Naskh, but beside a font whose own is a sans', () => {
    const first = (family: string) => fallbackFamilies(0x0639, 'sans', family).find((name) => name.startsWith('Noto'));
    expect([first('Arial'), first('Calibri'), first('Tahoma'), first('Segoe UI')])
      .toEqual(['Noto Naskh Arabic', 'Noto Naskh Arabic', 'Noto Sans Arabic', 'Noto Sans Arabic']);
  });
});

describe('measures of the fonts of Office', () => {
  provideAll();
  const height = (family: string) => { const [ascent = 0, descent = 0, gap = 0] = officeFont({ family })!.heights;
    return ascent + descent + gap; };
  // How high Word makes a line in them.
  test.each([['Calibri', 1.2207], ['Cambria', 1.1724], ['Times New Roman', 1.1499], ['Arial', 1.1499], ['Verdana', 1.2153],
    ['Segoe UI', 1.33]])('%s', (family, expected) => expect(height(family)).toBeCloseTo(expected, 2));
  test('Arial has measures of its own, not those of Arial Narrow', () => {
    const heights = (family: string) => officeFont({ family })!.heights.slice(0, 3);
    expect(heights('Arial')).toEqual([0.9053, 0.2119, 0.0327]);
    expect(heights('Arial Narrow')).toEqual([0.9219, 0.2104, 0.0151]);
  });
  test('widths where there is no replacement with the same', () => {
    expect(officeFont({ family: 'Verdana' })!.width('Hello')).toBeCloseTo((1539 + 1220 + 562 + 562 + 1243) / 2048, 2);
    expect(officeFont({ family: 'Verdana' })!.width('é')).toBe(officeFont({ family: 'Verdana' })!.width('e'));
    expect(officeFont({ family: 'Verdana',
      bold: true })!.width('Hello')).toBeGreaterThan(officeFont({ family: 'Verdana' })!.width('Hello')!);
    expect(officeFont({ family: 'Verdana' })!.width('ж')).toBeUndefined();
  });
  test('fonts of East Asia', () => {
    for (const family of ['SimSun', 'SimHei', 'MS Mincho', 'Batang'])
      expect(officeFont({ family })).toMatchObject({ eastAsian: true });
    expect(height('Batang')).toBeCloseTo(height('SimSun'));
    expect(officeFont({ family: 'SimHei' })!.width('ab')).toBe(1);
    expect(officeFont({ family: 'Batang' })!.width('ab')).toBe((1110 + 1180) / 2048);
    expect(officeFont({ family: 'SimSun' })!.width('中文，a')).toBe(3.5); // not as narrow as its letters
    expect(officeFont({ family: 'Yu Gothic' })!.width('が')).toBe(1);
    expect(officeFont({ family: 'Malgun Gothic' })!.width('가나다 라마바')).toBeCloseTo(6.352, 3);
    for (const bold of [false, true]) {
      const font = officeFont({ family: 'Malgun Gothic', bold })!;
      expect(font.width('「측량」')).toBeCloseTo(2 + 1169 / 1024, 4);
      expect(font.width('〈하구〉〔등대〕')).toBeCloseTo(4 + (1110 + 999) / 1024, 4);
    }
    expect(officeFont({ family: 'MS Gothic' })!.width('\u2612')).toBe(1); // Word's box to check, for which no other font has to make room
    expect(officeFont({ family: 'Verdana' })!.width('中')).toBeUndefined();
    expect(height('DengXian') * 1.3 * 10.5).toBeLessThan(15.6); // the grid of Word's Chinese pages of 44 lines
  });
  test('East Asian letters in Aptos keep their borrowed font widths and line metrics', () => {
    for (const family of ['Aptos', 'Aptos Display', 'Aptos Narrow', 'Calibri Light']) {
      const face = officeFont({ family })!;
      expect(face.width('「月がイＡａｶﾅ」')).toBe(8);
      expect(face.width('日Aｱ')).toBeCloseTo(1.5 + face.width('A')!);
      expect(face.borrowedLine?.('月')).toEqual({ heights: [0.8594, 0.1406], eastAsian: true });
      expect(face.borrowedLine?.('가')).toEqual({ heights: [1.0884, 0.2417], eastAsian: true });
      expect(face.borrowedLine?.('A')).toBeUndefined();
    }
    for (const family of ['SimSun', 'SimHei', 'Yu Gothic', 'Malgun Gothic', 'Microsoft YaHei']) {
      expect(officeFont({ family })!.width('日ｶﾀｶﾅ')).toBe(3);
    }
  });
  test('MS PGothic and MS UI Gothic share the signs and half-width kana but give kana different advances', () => {
    const pg = officeFont({ family: 'MS PGothic' })!, ui = officeFont({ family: 'MS UI Gothic' })!;
    expect(pg.width('あがイカ')).toBe((241 + 256 + 211 + 211) / 256);
    expect(ui.width('あがイカ')).toBe((209 + 213 + 185 + 183) / 256);
    for (const face of [pg, ui]) {
      expect(face.width('「日。Ａｶ')).toBe((128 + 256 + 170 + 183 + 144) / 256);
      expect(face.width('A ')).toBe((162 + 78) / 256);
    }
  });
  test('PowerPoint advances for proportional Mincho and the regular and bold East Asian faces', () => {
    const units = (family: string, chars: string, bold = false) => {
      const face = officeFont({ family, bold })!;
      return [...chars].map((letter) => face.width(letter)! * 2048);
    };
    expect(units('MS PMincho', 'A1がｶ日')).toEqual([1360, 1024, 1944, 1208, 2048]);
    expect(units('MS PMincho', 'A1がｶ日', true)).toEqual([1368, 1032, 1952, 1216, 2056]);
    expect(units('MS PGothic', 'A1がｶ日', true)).toEqual([1304, 1032, 2056, 1160, 2056]);
    expect(units('MingLiU', 'A1日')).toEqual([1024, 1024, 2048]);
    expect(units('PMingLiU', 'A1日')).toEqual([1388, 962, 2048]);
    expect(units('Yu Mincho', 'A1日', true)).toEqual([1421, 1089, 2009]);
    expect(units('Meiryo', 'A1日')).toEqual([1388, 1272, 2048]);
    expect(units('Meiryo', 'A1日', true)).toEqual([1516, 1386, 2048]);
    expect(units('Gulim', 'A1가', true)).toEqual([1298, 1156, 2009]);
    expect(units('Batang', 'A1가', true)).toEqual([1480, 1198, 2009]);
  });
  test('the kana of Meiryo UI and Yu Gothic UI are narrower than their square, the Chinese characters are not', () => {
    const units = (family: string, bold = false) => [...'A1がー。ｶ日'].map((letter) => officeFont({ family, bold })!.width(letter)! * 2048);
    expect(units('Meiryo UI')).toEqual([1388, 1272, 1672, 1672, 1360, 1024, 2048]);
    expect(units('Yu Gothic UI', true)).toEqual([1375, 824, 1755, 1350, 1360, 1024, 2048]);
    expect(officeFont({ family: 'Microsoft JhengHei UI' })!.width('Aが')).toBe((1419 + 2048) / 2048);
  });
  test('PowerPoint makes bold faces: wider where all letters fill a square or half of one, narrower elsewhere', () => {
    const points = (family: string, chars: string) => [...chars].map((letter) => officeFont({ family, bold: true })!.width(letter, [], 144)! * 18);
    for (const family of ['MS Gothic', 'MS Mincho', 'SimSun', 'NSimSun', 'SimHei', 'FangSong', 'KaiTi']) expect(points(family, 'A日ｶ')).toEqual([9.125, 18.125, 9.125]);
    expect(points('Dotum', 'A1日ー')).toEqual([11.75, 10.25, 17.625, 18.125]);  // the long vowel is borrowed from MS Gothic
    expect(points('Gungsuh', 'A1日ｶ')).toEqual([12.125, 10.25, 17.625, 9.125]);
    expect(points('Yu Gothic Light', 'A1日ｶ')).toEqual([10.75, 9.5, 17.625, 8.875]);
    expect(officeFont({ family: 'SimSun', bold: true })!.width('A日')).toBe(1.5); // not in Word and Excel
  });
  test('PowerPoint kerns the East Asian faces by the old table alone, which most of them lack', () => {
    const closer = (family: string) => { const face = officeFont({ family })!, width = (text: string) => face.width(text, [], 2048)!; return Math.round((width('A') + width('V') - width('AV')) * 2048); };
    expect(closer('Yu Gothic')).toBe(0);
    expect(closer('DengXian')).toBe(0);
    expect(closer('Microsoft YaHei UI')).toBe(closer('Malgun Gothic'));
    expect(closer('Malgun Gothic')).toBeGreaterThan(0);
  });
  test('PowerPoint makes a narrower bold Calibri Light, and Segoe UI has separate italic advances', () => {
    const bold = officeFont({ family: 'Calibri Light', bold: true })!;
    const italic = officeFont({ family: 'Calibri Light', bold: true, italic: true })!;
    expect(bold.width('A')).toBe(1154 / 2048);
    expect(bold.width('A', [], 2048)).toBe(1132 / 2048);
    expect(bold.width('a', [], 2048)).toBe(946 / 2048);
    expect(italic.width('a', [], 2048)).toBe(1019 / 2048);
    expect(italic.width('a', [], 144)! * 18).toBe(9);
    expect(officeFont({ family: 'Segoe UI', italic: true })!.width('a')).toBe(1110 / 2048);
    expect(officeFont({ family: 'Segoe UI', italic: true, bold: true })!.width('a')).toBe(1214 / 2048);
  });
  test('PowerPoint measures currency signs and the fine differences between Cambria and Caladea', () => {
    const cambria = officeFont({ family: 'Cambria', bold: true, italic: true })!;
    expect(cambria.width('1', [], 2048)).toBe(1173 / 2048);
    expect(cambria.width('i', [], 144)! * 18).toBe(5.5);
    expect(cambria.width('i')).toBeUndefined();
    expect(officeFont({ family: 'Aptos Narrow', italic: true })!.width('¥', [], 2048)).toBe(1038 / 2048);
    expect(officeFont({ family: 'Calibri Light', bold: true })!.width('¥', [], 2048)).toBe(1019 / 2048);
    expect(officeFont({ family: 'Trebuchet MS', bold: true })!.width('¥', [], 2048)).toBe(1168 / 2048);
    expect(officeFont({ family: 'Segoe UI' })!.width('₹', [], 2048)).toBe(1104 / 2048);
  });
  test('MS Mincho and MS Gothic punctuation can take either half a square or a whole one', () => {
    for (const family of ['MS Mincho', 'MS Gothic']) {
      const face = officeFont({ family })!;
      expect(face.width('永›∶‧')).toBe(2.5);
      expect(face.width('「永」！￠')).toBe(5);
      expect(face.width('ＡAｶﾀｶﾅ')).toBe(3.5);
      expect(face.width('永ー…—‐')).toBe(4.5);
      expect(face.width('日₩⋅月')).toBe(3);
      expect(face.width('日⁞月')).toBeCloseTo(2 + 1227 / 2048, 4);
      expect(face.width('日⁏月')).toBeCloseTo(2 + 438 / 2048, 4);
      expect(face.width('永🦅')).toBeUndefined();
    }
    expect(officeFont({ family: 'MS PMincho' })!.width('a!')).toBe((116 + 78) / 256);
  });
  test('Hangul takes one square per syllable even where Office borrows its letters', () => {
    for (const family of ['MS Gothic', 'MS Mincho', 'Yu Gothic', 'Gulim', 'Malgun Gothic', 'Batang', 'Arial', 'Calibri', 'Times New Roman']) {
      const face = officeFont({ family })!;
      expect(face.width('가나다')).toBe(3);
      expect(face.width('가나다')).toBe(3);
      expect(face.width('ㄱㅏ')).toBe(2);
    }
    expect(officeFont({ family: 'MS Gothic' })!.width('가 A나')).toBe(3);
  });
  test('Word gives East Asian fonts their horizontal ascent and descent with equal leading on each side', () => {
    // word-unicode2 G5 to G16, and the room below the pictures of word-mixed-heights MH5.
    const at = (family: string) => {
      const face = officeFont({ family })!;
      return scaled(face.heights, 12, face.eastAsian ? EAST_ASIAN_GAP : 0, face.across);
    };
    const line = (family: string) => {
      const { ascent, descent } = fontExtent(at(family));
      return [ascent + descent, descent].map((points) => Math.round(points * 10) / 10);
    };
    expect(line('Yu Gothic')).toEqual([17.2, 4.7]);
    expect(line('Yu Mincho')).toEqual(line('Yu Gothic'));
    expect(line('Meiryo')).toEqual([23.4, 8]);
    expect(line('SimSun')).toEqual([15.6, 3.5]);
    expect(line('DengXian')).toEqual([16.3, 4.7]);
    expect(line('PMingLiU')).toEqual([15.6, 4.2]);
    const gothic = at('Yu Gothic');
    expect(fontExtent(gothic, 'cells')).toEqual({ ascent: gothic.ascent, descent: gothic.descent });
    expect(fontExtent(gothic, 'writer').ascent).toBe(gothic.ascent + gothic.lineGap);
    expect(fontExtent(gothic, 'slides').descent).toBeCloseTo(14.4 * gothic.descent / (gothic.ascent + gothic.descent), 5);
  });
});
