import { expect, it } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Package } from '../../core/package/opc.ts';
import { createDrawing } from '../create.ts';
import { applyTheme, lookOf, settled, THEMES, viewAt } from '../edit/index.ts';
import { read, write } from '../files.ts';
import { DOCUMENT_PART, THEME_TYPE } from './names.ts';

const theme = THEMES.find(({ name }) => name === 'Citrus')!;

async function drawing() {
  const blank = createDrawing({ pages: [{ shapes: [{ name: 'Step', x: 0, y: 0, width: 90, height: 40, text: 'Start' }] }] });
  const drawing = applyAll(blank, settled(blank, applyTheme(blank, undefined, theme)).ops);
  const file = Package.read(await write(drawing)), link = file.relationships(DOCUMENT_PART).find(({ type }) => type === 'theme')!;
  return { file, link };
}

it('recovers the missing document relationship of a third-party theme and restores it on save', async () => {
  const { file, link } = await drawing();
  file.unrelate(DOCUMENT_PART, link.id);
  file.set('/visio/theme/theme2.xml', 'application/xml', '<other/>');
  file.set('/visio/embeddings/theme3.xml', THEME_TYPE, '<other/>');
  const back = await read(file.write());
  expect(back.themeParts).toHaveLength(1);
  expect(lookOf(viewAt(back, ['pages', 0, 'shapes', 0])!).fill).toMatchObject({ type: 'solid', color: { rgb: '4F7F00' } });
  const again = await write(back);
  expect(Package.read(again).related(DOCUMENT_PART, 'theme')).toBe(link.target);
  expect((await read(again)).themeParts).toEqual(back.themeParts);
});

it('leaves unused themes alone when the document has a working relationship', async () => {
  const { file, link } = await drawing();
  file.set('/visio/theme/theme48.xml', THEME_TYPE, '<other/>');
  const back = await read(file.write());
  expect(back.themeParts?.map(({ id }) => `/visio/theme/${id}.xml`)).toEqual([link.target]);
});
