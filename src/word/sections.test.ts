import { describe, expect, test } from 'vitest';
import { embedded, paragraph, run, type Inline } from '../core/text/text.ts';
import { createDocument } from './create.ts';
import { read, write } from './index.ts';
import type { NoteProps, SectionProps, WordDocument } from './model.ts';
import { allSections, gatherNotes, spreadNotes } from './sections.ts';

const note = (type: 'footnote' | 'endnote'): Inline => embedded({ type, content: { blocks: [paragraph('n')] } } as never);
const roman: NoteProps = { format: 'upperRoman', start: 3 };
// Two sections, with what the document and each of them say.
const made = (settings: Partial<Record<'footnotes' | 'endnotes', NoteProps>>, first: Partial<SectionProps> = {}, last: Partial<SectionProps> = {}): WordDocument => {
  const document = createDocument([]), { section } = document;
  return { ...document, body: { blocks: [paragraph([run('a'), note('footnote'), note('endnote')], { section: { ...section, ...first } } as never), paragraph('b')] }, settings: { ...document.settings, ...settings }, section: { ...section, ...last } };
};
const said = (document: WordDocument): unknown => [document.settings.footnotes, document.settings.endnotes, ...allSections(document).flatMap(({ footnotes, endnotes }) => [footnotes, endnotes])];

test('each section says how notes are numbered, but only the document where endnotes stand', () => {
  expect(said(spreadNotes(made({ footnotes: roman, endnotes: { position: 'sectionEnd', format: 'decimal' } }, { footnotes: { start: 1 } }))))
    .toEqual([roman, { position: 'sectionEnd', format: 'decimal' }, { format: 'upperRoman', start: 1 }, { format: 'decimal' }, roman, { format: 'decimal' }]);
});

test('what all sections say like the document is said once, and what the document alone says is nothing, as in Word', () => {
  expect(said(gatherNotes(made({ footnotes: roman }, { footnotes: { position: 'pageBottom', ...roman } }, { footnotes: roman })))).toEqual([roman, undefined, undefined, undefined, undefined, undefined]);
  expect(said(gatherNotes(made({ footnotes: roman, endnotes: { position: 'sectionEnd', ...roman } }, { endnotes: roman })))).toEqual([undefined, { position: 'sectionEnd' }, undefined, roman, undefined, undefined]);
});

describe('a file keeps them', () => {
  test.each(['docx', 'rtf', 'odt'] as const)('%s', async (format) => {
    const settings = { footnotes: { position: 'beneathText', format: 'upperRoman', start: 3 }, endnotes: { position: 'sectionEnd', format: 'decimal' } } as const, back = await read(await write(made(settings), format));
    expect([back.settings.footnotes, back.settings.endnotes]).toEqual([settings.footnotes, settings.endnotes]);
  });
  test('.doc, where each section says it', async () => {
    expect((await read(await write(made({ footnotes: roman }), 'doc'))).section.footnotes).toEqual(roman);
  });
});
