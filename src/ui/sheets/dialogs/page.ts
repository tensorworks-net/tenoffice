// The paper that a sheet is printed on, and what is above and below its cells there.
import { setPage } from '../../../sheets/edit/page.ts';
import { ask } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

const PAPERS = [['1', 'Letter'], ['5', 'Legal'], ['3', 'Tabloid'], ['8', 'A3'], ['9', 'A4'], ['11', 'A5']] as const;
const MARGINS = { left: 50.4, right: 50.4, top: 54, bottom: 54, header: 21.6, footer: 21.6 };

// Files say of each part where it is, `&L`, `&C` or `&R`. What is only in the middle is shown without that.
export const headerText = (code = ''): string => (/^&C/.test(code) && !/&[LR]/.test(code.slice(2)) ? code.slice(2) : code);
export const headerCode = (text: string): string | null => (!text.trim() ? null : /^&[LCR]/.test(text) ? text : `&C${text}`);

export async function pageDialog(ui: SheetsUi): Promise<void> {
  const { page = {} } = ui.sheet, { margins = MARGINS, headerFooter = {}, paper = 1 } = page, known = PAPERS.some(([number]) => number === String(paper)), length = (label: string, value: number) => ({ kind: 'number', label, unit: 'length', value, min: 0, half: true }) as const;
  const given = await ask(ui.kit, 'Page setup', { fields: {
    paper: { kind: 'choice', label: 'Paper', value: String(paper), options: known ? PAPERS : [[String(paper), 'As it is'], ...PAPERS], half: true }, landscape: { kind: 'choice', label: 'Orientation', value: page.landscape ? 'landscape' : 'portrait', options: [['portrait', 'Portrait'], ['landscape', 'Landscape']], half: true },
    fit: { kind: 'choice', label: 'Size', value: page.fitWidth !== undefined || page.fitHeight !== undefined ? (page.fitHeight ? 'page' : 'width') : 'scale', options: [['scale', 'As it is, or by the scale'], ['width', 'All columns on one page'], ['page', 'All on one page']], half: true }, scale: { kind: 'number', label: 'Scale', unit: '%', value: Math.round((page.scale ?? 1) * 100), min: 10, max: 400, half: true },
    top: length('Margin top', margins.top), bottom: length('Bottom', margins.bottom), left: length('Left', margins.left), right: length('Right', margins.right),
    header: { kind: 'text', label: 'Header', value: headerText(headerFooter.oddHeader), hint: '&A is the sheet, &D the date' }, footer: { kind: 'text', label: 'Footer', value: headerText(headerFooter.oddFooter), hint: 'Page &P of &N' },
    centerHorizontally: { kind: 'check', label: 'In the middle across', value: page.centerHorizontally ?? false, half: true }, centerVertically: { kind: 'check', label: 'In the middle down', value: page.centerVertically ?? false, half: true },
    gridLines: { kind: 'check', label: 'Print gridlines', value: page.gridLines ?? false, half: true }, headings: { kind: 'check', label: 'Print headings', value: page.headings ?? false, half: true },
  } });
  if (!given) return;
  const { fit, top = margins.top, bottom = margins.bottom, left = margins.left, right = margins.right } = given, { oddHeader: _, oddFooter: __, ...others } = headerFooter, header = headerCode(given.header), footer = headerCode(given.footer);
  ui.do((document, selection) => setPage(document, selection, {
    paper: Number(given.paper), ...(Number(given.paper) !== paper && { width: null, height: null }), landscape: given.landscape === 'landscape' || null, scale: fit === 'scale' && given.scale && given.scale !== 100 ? given.scale / 100 : null, fitWidth: fit === 'scale' ? null : 1, fitHeight: fit === 'scale' ? null : fit === 'page' ? 1 : 0,
    margins: { ...margins, top, bottom, left, right }, headerFooter: header || footer || Object.keys(others).length ? { ...others, ...(header && { oddHeader: header }), ...(footer && { oddFooter: footer }) } : null,
    centerHorizontally: given.centerHorizontally || null, centerVertically: given.centerVertically || null, gridLines: given.gridLines || null, headings: given.headings || null,
  }));
}
