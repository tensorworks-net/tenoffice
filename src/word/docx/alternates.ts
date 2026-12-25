// Choices between versions of the same content (mc:AlternateContent, part 3 of the standard).
import { attribute, child, elements, type XmlElement } from '../../core/package/xml.ts';

// Namespaces that came after the standard. A reader that does not know them is told to pass over what is in them.
export const LATER = ['w14', 'w15', 'w16', 'w16cex', 'w16cid', 'w16du', 'w16sdtdh', 'w16sdtfl', 'w16se', 'wp14'];
export const UNDERSTOOD: ReadonlySet<string> = new Set([
  ...LATER, ...'wps wpg wpc wpi a14 a15 a16 asvg adec c14 c15 c16 c16r2 c16r3 cx cx1 cx2 cx3 cx4 cx5 cx6 cx7 cx8 aink'.split(' '),
]);

export function chooseContent(element: XmlElement): { readonly content: XmlElement | undefined; readonly understood: XmlElement | undefined; readonly fallback: XmlElement | undefined; readonly unknown: XmlElement | undefined } {
  const choices = [...elements(element, 'mc:Choice')], fallback = child(element, 'mc:Fallback');
  const understood = choices.find((choice) => (attribute(choice, 'Requires') ?? '').split(/\s+/).every((prefix) => !prefix || UNDERSTOOD.has(prefix)));
  return { content: understood ?? fallback, understood, fallback, unknown: understood ? undefined : choices[0] };
}

// A fallback may itself be a choice between two.
export function innermost(content: XmlElement | undefined): XmlElement | undefined {
  const [first] = elements(content);
  return first?.name === 'mc:AlternateContent' ? innermost(chooseContent(first).content) : content;
}
