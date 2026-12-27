// The paper, and what is behind the text.
import { sectionsIn, setSectionProps } from '../../../word/edit/sections.ts';
import { setWatermark, watermarkOf } from '../../../word/edit/effects.ts';
import type { SectionProps } from '../../../word/model.ts';
import { ask } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

export async function pageDialog(ui: WordUi): Promise<void> {
  const props = sectionsIn(ui.document, ui.at)[0]?.props ?? ui.document.section, length = (label: string, value: number, min = 0) => ({ kind: 'number', label, unit: 'length', value, min, half: true }) as const;
  const given = await ask(ui.kit, 'Page', {
    fields: {
      width: length('Width', props.width, 18), height: length('Height', props.height, 18), marginTop: length('Margin top', props.marginTop, -2000), marginBottom: length('Bottom', props.marginBottom, -2000), marginLeft: length('Left', props.marginLeft), marginRight: length('Right', props.marginRight),
      headerDistance: length('Header from the edge', props.headerDistance), footerDistance: length('Footer from the edge', props.footerDistance), gutter: length('For binding', props.gutter ?? 0),
      verticalAlign: { kind: 'choice', label: 'Text on the page', value: props.verticalAlign ?? 'top', options: [['top', 'At the top'], ['center', 'In the middle'], ['justify', 'Spread out'], ['bottom', 'At the bottom']], half: true },
      firstPageDiffers: { kind: 'check', label: 'First page has its own header and footer', value: props.firstPageDiffers ?? false }, scope: { kind: 'choice', label: 'For', value: 'document', options: [['document', 'The whole document'], ['selection', 'This section'], ['onward', 'From here on']] },
    },
    check: ({ width = 0, marginLeft = 0, marginRight = 0, height = 0, marginTop = 0, marginBottom = 0 }) => (width - marginLeft - marginRight < 18 || height - Math.abs(marginTop) - Math.abs(marginBottom) < 18 ? 'The margins leave no room for text' : undefined),
  });
  if (!given) return;
  const { scope, firstPageDiffers, gutter, ...others } = given, { width = props.width, height = props.height } = others;
  ui.text((document, at) => setSectionProps(document, at, { ...others as Partial<SectionProps>, gutter: gutter || null, landscape: width > height || null, firstPageDiffers: firstPageDiffers || null }, scope as 'document'));
}

export async function watermarkDialog(ui: WordUi): Promise<void> {
  const now = watermarkOf(ui.document), given = await ask(ui.kit, 'Watermark', {
    fields: { text: { kind: 'text', label: 'Text', value: now?.text ?? '', hint: 'DRAFT' }, diagonal: { kind: 'check', label: 'Diagonal', value: true } },
  });
  if (given) ui.text((document, at) => setWatermark(document, at, given.text.trim() ? { text: given.text.trim(), diagonal: given.diagonal } : null));
}
