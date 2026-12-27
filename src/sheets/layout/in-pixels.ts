// Excel measures rows with the letters on the screen, where fonts with bitmaps can be quite different from
// their outlines. In Batang 9 a space and a hyphen are 4 and 6 pixels there, 3 and 4 by the outlines.
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Font } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { SAME_FONTS } from './excel-lines.ts';
import { memoize } from './memo.ts';
import { type Digit, PIXEL } from './sizes.ts';

// Regular, 8 through 12 pt, from space through ~, in pixels, one base 36 digit each (tools/office/letters.ps1).
// Arial was measured for AutoFit. On paper the line breaks follow the printer's widths.
const ARIAL = [
  '32466a72444634336666666666336666b8777668725768786877678a7873335646666646622528666646366a6664246',
  '33477b82445734337777777777337777c7899879936879998998797b777333574776773773363b77774737595554347',
  '43577c92445844447777777777448887d999998a93697b9a9a99799d797444574777773773373b77774747597774348',
  '45588da3556945448888888888449998f9abba9ba37a8bacacba9a9f998444585888884883373d888858487b7785359',
  '45699eb3556945449999999999449999gbbccbacb38b9dbcbcbb9bbfb99444795998994984383d899958487b7775359',
];
const ARIAL_10_BOLD = '44677a93445844447777777777448888d999988a94798b9a9a99899d987444874887884884474c888856487b8775358';
const WIDTHS: Readonly<Record<string, readonly string[]>> = {
  'calibri': [
    '24456882335533346666666666335555a6667557734659776765576a655343553665663563353966664546585543535',
    '34566983446634356666666666336666b776866884465a886876687b666454664775774674364a77774647595554646',
    '34567993446634357777777777336666c777866884475b897976687c766454664776764674464a77775647696654646',
    '35677ba3557745467777777777447777d988977994586caa8a87799d877565774786885784474c888856587b7765757',
    '45688bb4558845468888888888448887e999a87aa4587dab8b978a9e888565885887885884474c888857587b7765758',
  ],
  'batang': [
    '43466983446626246666666666336666a9888769845869887887787a7774b4663776764763363966665646796664346',
    '44577a94556646466666666666448686b988888994598b998a97789b7776b6664777875784374a877866577b7766669',
    '44487cb4557747467777777777448787c999988a93588b9a8a88999b8997c7774788884873473b788858477b7777778',
    '555a9db5667858568888888888558888d999998a93598b9a8a99999b89a7c7885788884873484c878866477b887777b',
    '555a9fd5559959579999999999558989eccccbaca57cafcdbdbabddecba8h8985898986994594e999978699b897888c',
  ],
  'dotum': [
    '43476a73445636246666666666337676b8788779835769798988789b8884b4563777774773363977774747696764346',
    '43577b84556646466666666666448686a889887983677b898988788a8886b66647777737733639777747376a6676669',
    '43577b84556646466666666666447676a889887983677b898988788a8886b66647777737733639777747376a6676669',
    '55589a85667858569999999999559898d8aaa98b93688cacacaa8a8eaa97e7784888884883373b898847488a887777b',
    '556d9dc5667858578888888888559898gaabaa9ca38a9dbcacaa9baebaa8e8865999995993483d9a9959598c989999c',
  ],
  'gulim': [
    '43577a73445535356666666666337676b8788779835769798988789b8884b4563777774773363977774747796764346',
    '44466a84556646466666666666448686c889887983687b998988888a8886b6664777773773363b777747376a7776669',
    '44487c84557747467777777777447777b899987a93687b9a9a99898c8897d7774888883883363b888858386a777777a',
    '55589b9566785856888888888855a8a8d9aaa98ba3688c9cacaa8a8e9897e7785888884883373b898848488a988777b',
    '555b9ea566785856888898888855b8b8daabaa9ba36a9dbcacaa9baebaa8e8886999995993483d9a9959598a989888c',
  ],
  'ms pgothic': [
    '32666672336626266666666666226665777776677367687878776778766464535556563562252866554546575553335',
    '43666672446626266666666666226665888887788377698878877889777464545666664663363966664646686653335',
    '437777834477373777777777773377769889877983787a898988888a887474545667674673363a77665657686663335',
    '53888893558838388888888888338887a9aaa88aa4898bab9b999a9b998585656778785783373b887757587a7774446',
    '548888a3558838388888888888338887baaba99ba49a9cababaa9aaca99585757888885783473c888867688a7874447',
  ],
};

function advances(fonts: Fonts, { family, size, bold, italic }: Font): string | undefined {
  if (bold || italic) return undefined;
  // Excel's advances are closer than the substitute's when Calibri is missing.
  if (family.toLowerCase() === 'calibri' && fonts.resolve(family) === family) return undefined;
  return entryOf(WIDTHS, (entryOf(SAME_FONTS, family) ?? family).toLowerCase())?.[size - 8];
}

// With seven- and eight-pixel digits, AutoFit reserves at least seven pixels. For long lines
// it takes four plus one per four digits of text. Convert the column back from printer points first.
export function wrappingRoom(width: number, digit: Digit, fonts: Fonts, font: Font, text: string, indent = 0): { room?: number; lines?: number; exact?: boolean } | undefined {
  const family = (entryOf(SAME_FONTS, font.family) ?? font.family).toLowerCase();
  const arial = digit.pixels === 7 && font.family.toLowerCase() === 'arial' && !font.italic &&
    (font.bold ? font.size === 10 && ARIAL_10_BOLD : ARIAL[font.size - 8]);
  if (!arial && !(digit.pixels === 7 && family === 'calibri') && !(digit.pixels === 8 && family === 'ms pgothic')) return undefined;
  if (!(arial || advances(fonts, font)) || !(arial ? /^[ -~\n]+$/ : /^[ -~]+$/).test(text)) return undefined;
  // AutoFit takes the indent in screen pixels before reserving room for long lines.
  // Arial 12 needs two more pixels even for short text with Calibri 11 as the default.
  const pixels = Math.round(width / digit.points) - (arial ? Math.round(indent / PIXEL) : 0) - (arial && font.size === 12 ? 2 : 0), four = digit.pixels * 4;
  const room = Math.min(pixels - 7, Math.floor((pixels - 4) * four / (four + 1)));
  if (!arial) return { room: room * PIXEL };
  // AutoFit wraps each paragraph separately. When the breaks within one are uncertain
  // it still takes at least two lines. Keep the provider's estimate if it needs more.
  let lines = 0, exact = true;
  for (const paragraph of text.split('\n')) {
    const count = linesOf(paragraph.trimEnd(), arial, room);
    if (count === undefined) exact = false;
    lines += count ?? 2;
  }
  return { lines, exact };
}

// Break at spaces, skipping the whole run at the start of a new line. Hyphenated
// words and lists of dashes have other break opportunities.
function linesOf(text: string, widths: string, room: number): number | undefined {
  if (text.trimStart().length < 2 || countPixels(text, widths) <= room) return 1;
  if (text.startsWith(' ') || /[^a-zA-Z0-9.,:!?'() -]/.test(text)) return undefined;
  if (text.includes('-') && (!text.includes(' - ') || text.indexOf('-') !== text.lastIndexOf('-'))) return undefined;
  const space = countPixels(' ', widths);
  let lines = 1, used = 0;
  for (const word of text.split(' ')) {
    if (!word) { used += space; continue; }
    const width = countPixels(word, widths);
    if (width > room) return undefined;
    if (used + width > room) { lines++; used = 0; }
    used += width + space;
  }
  return lines;
}

function countPixels(text: string, widths: string): number {
  let pixels = 0;
  for (let i = 0; i < text.length; i++) pixels += parseInt(widths[text.charCodeAt(i) - 32]!, 36);
  return pixels;
}

export const inPixels = memoize((fonts: Fonts): Fonts => withWidths(fonts, (text, font, options) => {
  const widths = advances(fonts, font);
  if (!widths || !/^[ -~]+$/.test(text)) return fonts.width(text, font, options);
  return countPixels(text, widths) * PIXEL;
}));

export function withWidths(fonts: Fonts, width: Fonts['width']): Fonts {
  // The provider may be frozen. A proxy of it directly could not substitute a fixed width method.
  return new Proxy(Object.create(fonts) as Fonts, {
    get(_, key) {
      if (key === 'width') return width;
      const value: unknown = Reflect.get(fonts, key);
      return typeof value === 'function' ? value.bind(fonts) : value;
    },
  });
}
