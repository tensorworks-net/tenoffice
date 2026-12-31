// What is said of a shape by number or by name: where it stands and how large it is, and where a click on it leads.
import { frameOf, isLine, offsetShapes, placeShapes, setShapeLink } from '../../../visio/edit/index.ts';
import { around } from '../../../core/drawing/edit/arrange.ts';
import { sizeOfPage } from '../../../visio/input/index.ts';
import { defaultLink } from '../../../visio/resolve/links.ts';
import { safeLink } from '../../../core/links.ts';
import { ask } from '../../kit/form.ts';
import { urlOf } from '../../text/links.ts';
import { nameOf } from '../tabs.ts';
import type { ChartUi } from '../ui.ts';

export async function placeByNumber(ui: ChartUi): Promise<void> {
  const page = sizeOfPage(ui.document, [...ui.path]), frames = page ? ui.picked.filter(({ view }) => !isLine(view)).map(({ view }) => frameOf(view, page)) : [], [first] = frames;
  if (!first) return;
  const box = frames.length > 1 ? around(frames) : first, isOne = frames.length === 1;
  const given = await ask(ui.kit, 'Size and position', { fields: {
    x: { kind: 'number', label: 'From the left', unit: 'length', half: true, value: box.x }, y: { kind: 'number', label: 'From the top', unit: 'length', half: true, value: box.y },
    width: { kind: 'number', label: 'Width', unit: 'length', half: true, value: isOne ? first.width : undefined, min: 0, optional: true }, height: { kind: 'number', label: 'Height', unit: 'length', half: true, value: isOne ? first.height : undefined, min: 0, optional: true },
    rotation: { kind: 'number', label: 'Angle', unit: '°', half: true, value: isOne ? Math.round((first.rotation ?? 0) * 100) / 100 : undefined, optional: true },
  } });
  if (!given) return;
  const { x, y, width, height, rotation } = given;
  ui.shapes((document, selection) => placeShapes(document, selection, {
    ...(x !== undefined && x !== box.x && { x }), ...(y !== undefined && y !== box.y && { y }), ...(width !== undefined && width !== first.width && { width }), ...(height !== undefined && height !== first.height && { height }),
    ...(rotation !== undefined && Math.abs(rotation - (isOne ? first.rotation ?? 0 : NaN)) !== 0 && { rotation }),
  }));
}

export async function linesBeside(ui: ChartUi): Promise<void> {
  const given = await ask(ui.kit, 'Lines beside the outline', { fields: { by: { kind: 'number', label: 'Distance', unit: 'length', value: 18, min: 0.1 } } });
  if (!given?.by) return;
  let isTooMuch = false;
  ui.shapes((document, selection) => { const { tooMuch = false, ...made } = offsetShapes(document, selection, given.by!); isTooMuch = tooMuch; return made; });
  if (isTooMuch) ui.kit.say('These shapes are too intricate for that');
  ui.focus();
}

export async function linkShape(ui: ChartUi): Promise<void> {
  const [first] = ui.picked;
  if (!first) return;
  const now = defaultLink(first.view), { pages } = ui.document;
  const options = pages.map((page, i) => [page.name, nameOf(page, i)] as const);
  if (now?.page && !now.url && !pages.some((page) => page.name === now.page)) options.push([now.page, now.page]);
  const given = await ask(ui.kit, 'Link', { fields: {
    url: { kind: 'text', label: 'Address', value: now?.url ?? '', hint: 'https://' }, page: { kind: 'choice', label: 'Or a page of this drawing', value: now?.url ? '' : now?.page ?? '', options: [['', 'None'], ...options] },
    description: { kind: 'text', label: 'Description', value: now?.description ?? '' },
  }, check: ({ url }) => (url.trim() && !safeLink(urlOf(url)) ? 'This address cannot be linked to' : undefined) });
  if (!given) return;
  const address = given.url.trim(), url = address && (now?.url === address ? address : urlOf(address)), description = given.description.trim();
  const page = url ? (url === now?.url ? now.page : undefined) : given.page;
  ui.shapes((document, selection) => setShapeLink(document, selection, url || page ? { ...(url && { url }), ...(page && { page }), ...(description && { description }) } : null));
}
