import { expect, test } from 'vitest';
import { embedded, isParagraph, paragraph, richText, run } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { MathEmbed } from '../model.ts';
import { fodt, odt } from './index.ts';

const omml = '<m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub><m:r><m:t>i</m:t></m:r></m:sub><m:sup><m:r><m:t>n</m:t></m:r></m:sup><m:e><m:r><m:t>i</m:t></m:r></m:e></m:nary></m:oMath>';
const equation = (display?: MathEmbed['display']): MathEmbed => ({ type: 'math', omml, ...(display && { display }) });

for (const format of [odt, fodt]) {
  test(`equations keep their size and whether they stand by themselves: ${format.id}`, async () => {
    const document = createDocument(richText([
      paragraph([run('See ', { size: 9 }), embedded(equation(), { size: 9 })]), paragraph([embedded(equation('center'), { size: 20 })], { align: 'center' }),
      paragraph([embedded(equation('left'), { size: 20 })]),
    ]));
    const { body } = await format.read!(await format.write!(document) as Uint8Array);
    const found = body.blocks.filter(isParagraph).flatMap(({ content }) => content.filter(({ embed }) => embed?.type === 'math'));
    expect(found.map(({ embed }) => (embed as MathEmbed).display)).toEqual([undefined, 'center', 'left']);
    expect(found.map(({ embed }) => (embed as MathEmbed).omml)).toEqual([omml, omml, omml]);
    if (format === odt) expect(found.map(({ props }) => props.size)).toEqual([9, 20, 20]); // a flat file has nowhere to say it
  });
}
