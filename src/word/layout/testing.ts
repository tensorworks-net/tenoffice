// Small documents for the tests, and what came of them in words. A letter is 5 points wide and a line 10 high; a page
// holds ten lines of twenty letters, with 10 points of margin around them.
import { painters } from '../../core/drawing/paint/testing.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { richText, type Block } from '../../core/text/text.ts';
import type { SectionProps, Settings, WordDocument } from '../model.ts';
import { layoutDocument, type WordLayout, type WordLayoutOptions } from './layout.ts';
import type { LaidPage, StoryFragment } from './types.ts';

export const SECTION: SectionProps = {
  width: 120, height: 120, marginTop: 10, marginBottom: 10, marginLeft: 10, marginRight: 10, headerDistance: 0, footerDistance: 0,
};

export type Parts = Omit<Partial<WordDocument>, 'body' | 'section' | 'settings'> & { readonly section?: Partial<SectionProps>;
  readonly settings?: Partial<Settings> };

const STYLES = { TableNormal: { type: 'table', name: 'Normal Table', default: true } }; // Without one Word has tables of its own kind.

export function wordDocument(body: string | readonly Block[], { section, settings, ...parts }: Parts = {}): WordDocument {
  return {
    kind: 'word', body: richText(body), headers: {}, styles: STYLES, listDefinitions: {}, lists: {}, comments: {}, theme: { lines: [], effects: [] },
    media: {}, properties: {},
    defaults: { character: { size: 10, font: { latin: 'Test' } }, paragraph: {} },
    settings: { defaultTabSize: 36, compatibility: { compatibilityMode: '15' }, ...settings },
    section: { ...SECTION, ...section }, ...parts,
  } as unknown as WordDocument;
}

export const lay = (document: WordDocument, options: Partial<WordLayoutOptions> = {}): WordLayout =>
  layoutDocument(document, { fonts: fixedFonts(), ...painters, ...options }).finish();

// The lines of a story with where they are on the page: '10,20 text'. Tables and floats are gone into.
export function linesOf(story: StoryFragment, x = 0, y = 0): string[] {
  const left = x + story.x, top = y + story.y, found: string[] = [];
  if (story.columns) return story.columns.flatMap((column) => linesOf(column, left, top));
  for (const block of story.blocks) {
    if (block.type === 'paragraph') {
      const { lines } = block.layout, start = lines[block.first]!.top;
      for (const line of lines.slice(block.first, block.last)) {
        const text = line.fragments.map((fragment) => (fragment.kind === 'tab' ? '\t' : fragment.kind === 'object' ? '#'
          : fragment.text ?? '')).join('');
        found.push(`${round(left + block.x + line.x)},${round(top + block.y + block.textTop + line.top - start)} ${text}`.trimEnd());
      }
    } else if (block.type === 'table') {
      for (const row of block.rows) for (const cell of row.cells) found.push(...linesOf(cell.content, left + block.x + cell.x,
        top + block.y + cell.y));
    }
  }
  for (const float of story.floats) if (float.content) found.push(...linesOf(float.content, left + float.x, top + float.y));
  return found;
}

export const bodyOf = (page: LaidPage): string[] => page.bands.flatMap((band) => band.columns.flatMap((column) => linesOf(column)));
export const bodiesOf = ({ pages }: WordLayout): string[][] => pages.map(bodyOf);
export const textsOf = (layout: WordLayout): string[][] => bodiesOf(layout).map((lines) => lines.map((line) => line.replace(/^\S+ ?/, '')));

const round = (value: number): number => Math.round(value * 100) / 100;
