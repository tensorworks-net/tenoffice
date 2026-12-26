// What other programs put on the clipboard, pasted into a new document, sheet and slide of ours, by what the applications
// themselves do then, without a browser.
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import type { Clipboard } from '../../src/core/text/edit/input/index.ts';
import { sit as sitAtSheet } from '../../src/sheets/input/testing.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { createPresentation } from '../../src/slides/create.ts';
import { Person } from '../../src/slides/input/testing.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { createDocument } from '../../src/word/create.ts';
import { sit as sitAtDocument } from '../../src/word/input/testing.ts';
import type { WordDocument } from '../../src/word/model.ts';

export async function intoWord(clipboard: Clipboard, document: WordDocument = createDocument(''), files: readonly File[] = []): Promise<WordDocument> {
  const place = { path: ['body'], offset: 0 }, me = await sitAtDocument(document, { anchor: place, focus: place });
  const command = await me.commands.paste(clipboard, files);
  me.done(command?.(me.editor.document, me.editor.selection!));
  return me.editor.document;
}

export async function intoSheet(clipboard: Clipboard, files: readonly File[] = []): Promise<Workbook> {
  const me = sitAtSheet();
  await me.paste(clipboard, files);
  return me.editor.document;
}

export async function intoSlide(clipboard: Clipboard, document: Presentation = createPresentation({ slides: [{ layout: 'Blank' }] }), files: readonly File[] = []): Promise<Presentation> {
  const me = new Person(document, { fonts: fixedFonts() });
  await me.paste(clipboard, files);
  return me.document;
}
