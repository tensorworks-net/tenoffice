// Changes what is printed above and below all pages.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { child, elements, parseXml, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { VisioDocument } from '../model.ts';
import { DOTS, ELEMENT, headerFooterOf, INCH, PLACES, type HeaderFooter } from '../resolve/header-footer.ts';
import { nothing, rounded } from './context.ts';

export { headerFooterOf, type HeaderFooter, type Thirds } from '../resolve/header-footer.ts';

const REGULAR = 400, BOLD = 700, USUAL_SIZE = 8;

// What `change` does not speak of stays: an empty text takes one away, and all of it goes when no text is left.
export function setHeaderFooter<S>(drawing: VisioDocument, selection: S, change: HeaderFooter): Edit<S> {
  const { extra = '' } = drawing, was = headerFooterOf(drawing), next: HeaderFooter = { ...was, ...change, header: { ...was.header, ...change.header }, footer: { ...was.footer, ...change.footer } };
  const [text] = ELEMENT.exec(extra) ?? [], [old] = text === undefined ? [] : elements(parseXml(`<kept>${text}</kept>`)), texts = PLACES.flatMap(([where, side, name]) => { const said = next[where]?.[side]; return said ? [xml(`vis:${name}`, null, said)] : []; });
  const { headerMargin = INCH / 4, footerMargin = INCH / 4, font = 'Arial', size = USUAL_SIZE, bold = false, italic = false, color } = next, margin = (name: string, points: number): XmlElement => xml(`vis:${name}`, null, String(rounded(Math.max(0, points) / INCH)));
  const root = texts.length ? xml('vis:HeaderFooter', { ...old?.attributes, HeaderFooterColor: color === undefined ? old?.attributes['HeaderFooterColor'] : `#${color}` }, margin('HeaderMargin', headerMargin), margin('FooterMargin', footerMargin), texts, xml('vis:HeaderFooterFont', {
    ...(old && child(old, 'vis:HeaderFooterFont')?.attributes), Height: -Math.round((Math.max(1, size) * DOTS) / INCH), Weight: bold ? BOLD : REGULAR, Italic: italic ? 1 : 0, FaceName: font,
  })) : undefined;
  const said = root ? serialize(root) : '', all = text === undefined ? extra + said : extra.replace(ELEMENT, () => said);
  if (all === extra) return nothing(selection);
  const draft = new Draft(drawing);
  draft.set(['extra'], all || undefined);
  return { ops: draft.ops, selection };
}
