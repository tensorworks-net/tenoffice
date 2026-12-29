// The header and the footer of a page that is printed. They stand in its margins, over whatever is there.
import type { TextBody } from '../../core/drawing/model.ts';
import { layoutText, paintText } from '../../core/drawing/paint/text.ts';
import { translation, type Item, type Scene } from '../../core/paint/scene.ts';
import { paragraph, richText, run } from '../../core/text/text.ts';
import type { VisioDocument, VisioPage } from '../model.ts';
import { headerFooterOf, headerText, INCH } from '../resolve/header-footer.ts';
import { sizeOf } from '../resolve/pages.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';

const USUAL_MARGIN = INCH / 4, USUAL_SIZE = 8, ALIGNS = { left: 'start', center: 'center', right: 'end' } as const;

export function headerFooter(drawing: VisioDocument, page: VisioPage, number: number, count: number, environment: VisioEnvironment): Scene {
  const { headerMargin = USUAL_MARGIN, footerMargin = USUAL_MARGIN, font = 'Arial', size = USUAL_SIZE, bold = false, italic = false, color = '000000', ...texts } = headerFooterOf(drawing);
  if (!texts.header && !texts.footer) return [];
  const { width, height } = sizeOf(drawing, page), { sheet } = pageSheets(drawing, page), margin = (side: string): number => Math.max(0, sheet.number(`Page${side}Margin`, 0.25) * INCH), left = margin('Left'), room = Math.max(1, width - left - margin('Right'));
  const { fileName, now } = environment, facts = { name: page.name, number, count, ...(fileName !== undefined && { fileName }), ...(now && { now }) };
  const painting = environmentFor(drawing, environment), items: Item[] = [];
  for (const [which, top] of [['header', headerMargin], ['footer', footerMargin]] as const) for (const [side, align] of Object.entries(ALIGNS)) {
    const said = headerText(texts[which]?.[side as keyof typeof ALIGNS] ?? '', facts);
    if (!said.trim()) continue;
    const body: TextBody = { insetLeft: 0, insetRight: 0, insetTop: 0, insetBottom: 0, anchor: which === 'header' ? 'top' : 'bottom' }, tall = Math.max(1, height - 2 * top);
    const text = richText(said.split(/\r\n?|\n/).map((line) => paragraph([run(line, { font: { latin: font, eastAsian: font, complex: font }, size, bold, italic, color: { rgb: color } })], { align })));
    const layout = layoutText(text, body, { width: room, height: tall, matrix: translation(left, top) }, { drawing: { type: 'shape', id: which }, defaults: {} }, painting);
    if (layout) items.push(...paintText(layout, body, painting));
  }
  return items.length ? [{ type: 'group', items, source: 'background', tag: { role: 'Artifact' } }] : [];
}
