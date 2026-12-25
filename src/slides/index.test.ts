import { expect, test } from 'vitest';
import type { Shape } from '../core/drawing/model.ts';
import { isParagraph, richText } from '../core/text/text.ts';
import { createPresentation, DEFAULT_THEME, PRESENTATION_FORMATS, read, write, type Presentation, type PresentationFormat } from './index.ts';

const blank = createPresentation(), title = { ...blank.slides[0]!.shapes[0]!, text: richText('Hello') } as Shape;
const presentation: Presentation = { ...blank, slides: [{ ...blank.slides[0]!, shapes: [title] }] };
const said = ({ slides }: Presentation): string => slides.flatMap(({ shapes }) => shapes).map((shape) => (shape.type === 'shape' ? shape.text?.blocks ?? [] : [])
  .filter(isParagraph).map(({ content }) => content.map(({ text }) => text).join('')).join()).join();

// OpenDocument has no writer yet. Whoever adds it takes the three out of here.
const ONLY_READ: ReadonlySet<PresentationFormat> = new Set(['odp', 'otp', 'fodp']);

test.each(PRESENTATION_FORMATS.filter((format) => !ONLY_READ.has(format)))('what is written as %s is known by its content', async (format: PresentationFormat) => {
  expect(said(await read(await write(presentation, format)))).toBe('Hello');
});

test('a file with a password is opened with it alone', async () => {
  const data = await write(presentation, 'pptx', { password: 'secret' });
  expect(said(await read(data, { password: 'secret' }))).toBe('Hello');
  await expect(read(data)).rejects.toThrow(/password/i);
});

test('files that hold no presentation are refused', async () => {
  await expect(read(new TextEncoder().encode('%PDF-1.7'))).rejects.toThrow(/no presentation/);
});

test('a new presentation has the eleven layouts, in its own proportions', () => {
  const wide = Object.values(blank.layouts), old = Object.values(createPresentation({ width: 720, height: 540 }).layouts);
  expect(wide.map(({ name }) => name)).toEqual([
    'Title Slide', 'Title and Content', 'Section Header', 'Two Content', 'Comparison', 'Title Only', 'Blank', 'Content with Caption', 'Picture with Caption', 'Title and Vertical Text', 'Vertical Title and Text',
  ]);
  for (const [i, { shapes }] of old.entries()) for (const [j, { frame }] of shapes.entries()) {
    const { frame: before } = wide[i]!.shapes[j]!;
    if (before) expect(frame).toMatchObject({ x: before.x * 0.75, y: before.y, width: before.width * 0.75, height: before.height });
  }
  const themed = createPresentation({ theme: { ...DEFAULT_THEME, name: 'Ours' } });
  expect(Object.values(themed.themes).map(({ name }) => name)).toEqual(['Ours']);
});
