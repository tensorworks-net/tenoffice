import { expect, test } from 'vitest';
import type { Shadow } from '../core/drawing/model.ts';
import { embedded, paragraph, richText, type Paragraph } from '../core/text/text.ts';
import { createDocument } from './create.ts';
import { doc } from './doc/index.ts';
import type { InlineDrawing } from './model.ts';
import { rtf } from './rtf/index.ts';

const shape = (shadow: Partial<Shadow>): InlineDrawing => ({
  type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 60, height: 30 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FFFFFF' } },
    effects: { outerShadow: { color: { rgb: '000000' }, blur: 0, distance: 3, direction: 45, ...shadow } } },
}) as InlineDrawing;

test.each([['doc', doc], ['rtf', rtf]] as const)('in %s, which does not say it, soft shadows have room in their line and those of old versions have none', async (_, format) => {
  const made = createDocument(richText([paragraph([embedded(shape({ blur: 6, align: 'tl' })), embedded(shape({}))])]));
  const read = await format.read!(await format.write!(made) as Uint8Array), [first] = read.body.blocks;
  const [soft, hard] = (first as Paragraph).content.map(({ embed }) => embed as InlineDrawing);
  expect(soft!.overhang).toEqual({ left: 4.5, top: 4.5, right: 9, bottom: 9 });
  expect(hard).not.toHaveProperty('overhang');
});
