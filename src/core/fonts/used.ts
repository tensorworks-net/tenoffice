// Which fonts pages are in, and what shows each of them: for an application that wants to tell a person "this document uses
// fonts that you do not have".
//
//   const missing = fontsUsed(layout.pages.map(paint), fontsFor(document, fonts)).filter(({ from }) => from === 'other');
//
// With fonts of the web (web.ts) ask when there is nothing left to load.
import type { Font, Paint, Scene } from '../paint/scene.ts';
import type { Fonts } from './fonts.ts';
import { officeFont } from './office-fonts.ts';
import { canonicalName, isItself, plain } from './substitutes.ts';

export interface UsedFont {
  readonly family: string;                 // as the document names it
  readonly from: 'here' | 'document' | 'other'; // it is there, it came in the document's file, or another stands in for it
  readonly shownIn: string;                // the one that stands in for it, or itself
  readonly asWide: boolean;                // its letters take the room that they take in the font itself, so that lines end where they should
  readonly letters: number;                // of the text that are in it
}

// Made to be as wide as those of Office, so that nothing has to be known of their widths.
const TWINS: ReadonlySet<string> = new Set(Object.entries({
  calibri: 'carlito', cambria: 'caladea', arial: 'liberation sans, arimo, nimbus sans, tex gyre heros', 'arial narrow': 'liberation sans narrow, nimbus sans narrow',
  'times new roman': 'liberation serif, tinos, nimbus roman, tex gyre termes', 'courier new': 'liberation mono, cousine, nimbus mono ps, tex gyre cursor',
  georgia: 'gelasio', 'segoe ui': 'selawik', 'segoe ui light': 'selawik light', 'segoe ui semibold': 'selawik semibold', 'segoe ui semilight': 'selawik semilight',
}).flatMap(([name, others]) => others.split(', ').map((other) => `${name}/${other}`)));
const PLAIN = ['-kern', '-liga', '-clig'];
const MOST_LETTERS = 60;                   // that are compared

interface Seen { readonly font: Font; letters: number; readonly some: Set<string> }

// The one that most of the text is in comes first.
export function fontsUsed(pages: Iterable<{ readonly scene: Scene }>, fonts: Fonts): readonly UsedFont[] {
  const seen = new Map<string, Seen>();
  for (const { scene } of pages) look(scene, seen);
  return [...seen.values()].filter(({ letters }) => letters).sort((a, b) => b.letters - a.letters).map(({ font, letters, some }): UsedFont => {
    const { family } = font, resolved = fonts.resolve(family), usual = canonicalName(family), own = [plain(family), usual].includes(resolved.toLowerCase());
    const from = own ? 'here' : isItself(family, resolved) ? 'document' : 'other';
    return { family, from, shownIn: from === 'other' ? resolved : family, letters,
      asWide: from !== 'other' || TWINS.has(`${usual}/${resolved.toLowerCase()}`) || isAsWide({ ...font, family: usual, size: 1 }, [...some].join(''), fonts) };
  });
}

function look(scene: Scene, seen: Map<string, Seen>): void {
  const inside = (paint: Paint | undefined) => { if (paint?.type === 'pattern') look(paint.tile, seen); };
  for (const item of scene) {
    if (item.type === 'group') look(item.items, seen);
    else if (item.type === 'path') {
      inside(item.fill);
      inside(item.stroke?.paint);
    } else if (item.type === 'text' && item.text.trim()) {
      const { text, font } = item;
      let one = seen.get(font.family);
      if (!one) seen.set(font.family, (one = { font, letters: 0, some: new Set() }));
      for (const letter of text) {
        if (!letter.trim()) continue;
        one.letters++;
        if (one.some.size < MOST_LETTERS) one.some.add(letter);
      }
    }
  }
}

function isAsWide(font: Font, letters: string, fonts: Fonts): boolean {
  const width = officeFont(font)?.width(letters, PLAIN);
  return width !== undefined && Math.abs(fonts.width(letters, font, { features: PLAIN }) - width) < 0.001 * width;
}
