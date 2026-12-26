// The part of canvas-lines.browser.ts that runs in the browser too: where the lines of a document begin, and what is in them.
import { addDocumentFonts, fontsFor } from '../src/core/fonts/document-fonts.ts';
import { canvasFonts } from '../src/core/fonts/canvas-fonts.ts';
import type { Fonts, TextOptions } from '../src/core/fonts/fonts.ts';
import type { Font } from '../src/core/paint/scene.ts';
import { read } from '../src/word/files.ts';
import { areasOf, layoutDocument } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';

export interface LineList {
  readonly pages: number;
  readonly lines: readonly {
    readonly at: string;                   // the paragraph and the first letter in it
    readonly height: number;
    readonly words: readonly { readonly text: string; readonly font: Font; readonly options: TextOptions }[];
  }[];
}

export async function linesOf(document: WordDocument, fonts: Fonts): Promise<LineList> {
  const layout = layoutDocument(document, { fonts }).finish(), lines: LineList['lines'][number][] = [];
  for (const page of layout.pages) {
    for (const { path, fragment } of areasOf(layout.context, page)) {
      for (const [i, block] of fragment.blocks.entries()) {
        if (block.type !== 'paragraph') continue;
        for (const line of block.layout.lines.slice(block.first, block.last)) {
          lines.push({ at: `${path.join('/')}/${fragment.from.block + i}:${line.start}`, height: line.height, words: line.fragments.flatMap(({ text, font, features, rtl, language }) =>
            (text?.trim() && font ? [{ text, font, options: { ...(features && { features }), ...(rtl && { rtl }), ...(language && { language }) } }] : [])) });
        }
      }
    }
  }
  return { pages: layout.pages.length, lines };
}

const opened = new Map<number, Fonts>();
let fonts: Fonts | undefined;

export async function open(index: number, name: string): Promise<LineList> {
  const document = await read(new Uint8Array(await (await fetch(`/file/${index}`)).arrayBuffer()), { name });
  await addDocumentFonts(document);
  const own = fontsFor(document, fonts ??= canvasFonts());
  opened.clear();
  opened.set(index, own);
  return linesOf(document, own);
}

export const measure = (index: number, words: LineList['lines'][number]['words']): readonly number[] => words.map(({ text, font, options }) => opened.get(index)!.width(text, font, options));
