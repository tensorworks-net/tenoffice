// How large the page is, at what scale it is drawn, and what lies behind it.
import { chain } from '../../../core/document/op.ts';
import { fitPage, growsByItself, headerFooterOf, pageJumpsOf, renamePage, setBackground, setHeaderFooter, setIsBackground, setPageJumps, setPageLook, type PageJumps, type ShapeSelection, type Thirds } from '../../../visio/edit/index.ts';
import { sizeOf } from '../../../visio/layout/index.ts';
import type { VisioDocument } from '../../../visio/model.ts';
import { pageSheets } from '../../../visio/resolve/sheets.ts';
import { ask } from '../../kit/form.ts';
import { nameOf } from '../tabs.ts';
import type { ChartUi } from '../ui.ts';

const INCH = 72, MM = 72 / 25.4;
const SIZES: readonly (readonly [string, number, number])[] = [
  ['Letter', 8.5 * INCH, 11 * INCH], ['Legal', 8.5 * INCH, 14 * INCH], ['Tabloid', 11 * INCH, 17 * INCH], ['A5', 148 * MM, 210 * MM], ['A4', 210 * MM, 297 * MM], ['A3', 297 * MM, 420 * MM], ['A2', 420 * MM, 594 * MM], ['A1', 594 * MM, 841 * MM], ['A0', 841 * MM, 1189 * MM],
];
const SCALES = [1, 2, 5, 10, 12, 20, 24, 25, 48, 50, 96, 100, 200, 500, 1000];
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1;

export async function setUpPage(ui: ChartUi): Promise<void> {
  const { index, sheet, document } = ui;
  if (!sheet) return;
  const { width, height, scale } = sizeOf(document, sheet), larger = Math.round(72 / scale * 1000) / 1000, [short, long] = [Math.min(width, height), Math.max(width, height)], size = SIZES.find(([, a, b]) => near(a, short) && near(b, long))?.[0] ?? 'other';
  const behind = document.pages.filter((page) => page.background && page.id !== sheet.id), scales = SCALES.includes(larger) ? SCALES : [...SCALES, larger].sort((a, b) => a - b);
  const jumps = pageJumpsOf(pageSheets(document, sheet)), grows = growsByItself(document, index);
  const given = await ask(ui.kit, 'Page setup', {
    fields: {
      name: { kind: 'text', label: 'Name', value: nameOf(sheet, index) },
      size: { kind: 'choice', label: 'Size', half: true, value: size, options: [...SIZES.map(([name]) => [name, name] as const), ['other', 'By width and height'], ['fit', 'To fit what is on it']] },
      way: { kind: 'choice', label: 'Orientation', half: true, value: width > height ? 'landscape' : 'portrait', options: [['landscape', 'Landscape'], ['portrait', 'Portrait']] },
      width: { kind: 'number', label: 'Width', unit: 'length', half: true, value: width, min: 7.2, max: 200 * INCH }, height: { kind: 'number', label: 'Height', unit: 'length', half: true, value: height, min: 7.2, max: 200 * INCH },
      scale: { kind: 'choice', label: 'Scale', half: true, value: String(larger), options: scales.map((to) => [String(to), to === 1 ? 'None' : `1:${to}`] as const) },
      behind: { kind: 'choice', label: 'Background', half: true, value: sheet.behind ?? '', options: [['', 'None'], ...behind.map((page) => [page.id, page.name] as const)] },
      jumps: { kind: 'choice', label: 'Which line jumps', half: true, value: jumps.which, options: [['none', 'Neither'], ['across', 'Horizontal'], ['upright', 'Vertical'], ['last', 'Last routed'], ['upper', 'Front'], ['lower', 'Back']] },
      style: { kind: 'choice', label: 'Jump style', half: true, value: jumps.style, options: [
        ['arc', 'Arc'], ['gap', 'Gap'], ['square', 'Square'], ['corner', 'Triangle'], ['threeSides', '3 sides'], ['fourSides', '4 sides'], ['fiveSides', '5 sides'], ['sixSides', '6 sides'], ['sevenSides', '7 sides'],
      ] },
      horizontal: { kind: 'choice', label: 'Horizontal jumps', half: true, value: jumps.horizontal, options: [['default', 'Default'], ['up', 'Up'], ['down', 'Down']] },
      vertical: { kind: 'choice', label: 'Vertical jumps', half: true, value: jumps.vertical, options: [['default', 'Default'], ['left', 'Left'], ['right', 'Right']] },
      x: { kind: 'number', label: 'Horizontal size', unit: '%', half: true, min: 0, value: jumps.factorX * 100 },
      y: { kind: 'number', label: 'Vertical size', unit: '%', half: true, min: 0, value: jumps.factorY * 100 },
      grows: { kind: 'check', label: 'Grows with what is put beside it', value: grows },
      background: { kind: 'check', label: 'A background for other pages', value: sheet.background ?? false },
    }, check: ({ name, x, y }) => {
      if (document.pages.some((page, i) => i !== index && nameOf(page, i).toLowerCase() === name.trim().toLowerCase())) return 'There is a page with that name';
      if (x !== undefined && x < 0 || y !== undefined && y < 0) return 'Jump sizes cannot be negative';
      return undefined;
    },
  });
  if (!given) return;
  const preset = SIZES.find(([name]) => name === given.size), isTurned = given.way === (width > height ? 'portrait' : 'landscape');
  let wide = given.width ?? width, high = given.height ?? height;
  if (preset && (given.size !== size || isTurned)) [, wide, high] = given.way === 'landscape' ? [preset[0], preset[2], preset[1]] : preset;
  else if (isTurned && near(wide, width) && near(high, height)) [wide, high] = [high, wide];
  const name = given.name.trim(), to = Number(given.scale);
  const settings: Partial<PageJumps> = {
    ...(given.jumps !== jumps.which && { which: given.jumps as PageJumps['which'] }),
    ...(given.style !== jumps.style && { style: given.style as PageJumps['style'] }),
    ...(given.horizontal !== jumps.horizontal && { horizontal: given.horizontal as typeof jumps.horizontal }),
    ...(given.vertical !== jumps.vertical && { vertical: given.vertical as typeof jumps.vertical }),
    ...(given.x !== undefined && given.x !== jumps.factorX * 100 && { factorX: given.x / 100 }),
    ...(given.y !== undefined && given.y !== jumps.factorY * 100 && { factorY: given.y / 100 }),
  };
  ui.change((before, chosen) => chain(before, chosen, ...[
    name !== '' && name !== nameOf(sheet, index) && ((now: VisioDocument, selection: ShapeSelection) => renamePage(now, selection, index, name)),
    (given.size !== 'fit' && (!near(wide, width) || !near(high, height)) || to !== larger) && ((now: VisioDocument, selection: ShapeSelection) => setPageLook(now, selection, index, { width: wide, height: high, ...(to !== larger && { scale: to }) })),
    given.grows !== grows && ((now: VisioDocument, selection: ShapeSelection) => setPageLook(now, selection, index, { grows: given.grows })),
    Object.keys(settings).length > 0 && ((now: VisioDocument, selection: ShapeSelection) => setPageJumps(now, selection, index, settings)),
    given.size === 'fit' && ((now: VisioDocument, selection: ShapeSelection) => fitPage(now, selection, index)),
    given.background !== (sheet.background ?? false) && ((now: VisioDocument, selection: ShapeSelection) => setIsBackground(now, selection, index, given.background)),
    given.behind !== (sheet.behind ?? '') && ((now: VisioDocument, selection: ShapeSelection) => setBackground(now, selection, index, given.behind || null)),
  ].filter((step) => step !== false)));
}

// What is printed above and below every page. The codes in it are those of Visio: `&p` is the number of the page.
const SIDES = [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] as const;
export async function setUpHeader(ui: ChartUi): Promise<void> {
  const now = headerFooterOf(ui.document), text = (of: Thirds | undefined, side: keyof Thirds, label: string, hint?: string) => ({ kind: 'text', label, half: true, value: of?.[side] ?? '', ...(hint !== undefined && { hint }) }) as const;
  const given = await ask(ui.kit, 'Header and footer', {
    fields: {
      headerLeft: text(now.header, 'left', 'Header, left'), footerLeft: text(now.footer, 'left', 'Footer, left'),
      headerCenter: text(now.header, 'center', 'Header, center', '&f'), footerCenter: text(now.footer, 'center', 'Footer, center', 'Page &p of &P'),
      headerRight: text(now.header, 'right', 'Header, right', '&d'), footerRight: text(now.footer, 'right', 'Footer, right'),
    },
  });
  if (!given) return;
  const thirds = (which: 'header' | 'footer'): Thirds => Object.fromEntries(SIDES.map(([side, label]) => [side, given[`${which}${label}`].trim()]));
  ui.change((document, selection) => setHeaderFooter(document, selection, { header: thirds('header'), footer: thirds('footer') }));
}
