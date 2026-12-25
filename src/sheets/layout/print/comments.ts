// The notes of a sheet as a list on pages of their own, after its cells: "Comments: at end of sheet".
import { type Scene } from '../../../core/paint/scene.ts';
import { layoutBlock, paintBlock, type BlockParagraph } from '../../../core/text/layout.ts';
import type { Sheet, Workbook } from '../../model.ts';
import type { SheetEnvironment } from '../environment.ts';
import { looksOf } from '../look.ts';
import { noteParagraphs } from '../notes.ts';

const LABEL = 60, GAP = 12;                // points: the width of "Comment:", and what is between two notes

export function commentPages(
  workbook: Workbook, { comments = [] }: Sheet, room: { readonly width: number; readonly height: number }, scale: number, environment: SheetEnvironment,
): Scene[] {
  const { fonts } = environment, looks = looksOf(workbook, fonts), plain = looks.style({}), bold = looks.style({ bold: true }, plain);
  const width = room.width / scale, height = room.height / scale, pages: Scene[][] = [[]];
  let y = 0;
  for (const { cell, text } of comments) {
    const line = (label: string, content: string): readonly BlockParagraph[] =>
      [{ paragraph: { inlines: [{ text: label, style: bold }, { text: content, style: plain }], mark: plain } }];
    const head = layoutBlock(line('Cell: ', cell), { fonts, width }), label = layoutBlock(line('Comment:', ''), { fonts, width: LABEL });
    const body = layoutBlock(noteParagraphs(text, plain, looks), { fonts, width: Math.max(1, width - LABEL) });
    const taken = head.height + body.height;
    if (y > 0 && y + taken > height) {
      pages.push([]);
      y = 0;
    }
    pages.at(-1)!.push(paintBlock(head, 0, y), paintBlock(label, 0, y + head.height), paintBlock(body, LABEL, y + head.height));
    y += taken + GAP;
  }
  return pages.map((parts) => parts.flat());
}
