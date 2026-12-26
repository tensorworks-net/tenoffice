// How notes are numbered and where they go: text:notes-configuration (§14.9.2) ↔ the settings of a document.
import { integer, words } from '../../core/odf/values.ts';
import { defined } from '../../core/odf/values.ts';
import { child, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, richText, type RichText } from '../../core/text/text.ts';
import type { NoteProps, NoteSeparators } from '../model.ts';
import { readNumberFormat, writeNumberFormat } from './numbers.ts';

const POSITIONS = words<NonNullable<NoteProps['position']>>({ page: 'pageBottom', text: 'beneathText', section: 'sectionEnd', document: 'documentEnd' });
const RESTARTS = words<NonNullable<NoteProps['restart']>>({ document: 'continuous', chapter: 'section', page: 'page' });

export type NoteKind = 'footnote' | 'endnote';

export function readNoteProps({ attributes }: XmlElement, kind: NoteKind): NoteProps | undefined {
  const start = integer(attributes['text:start-value']) ?? 0, format = readNumberFormat(attributes['style:num-format']), restart = RESTARTS.read(attributes['text:start-numbering-at']);
  const position = POSITIONS.read(attributes['text:footnotes-position']), props = defined<NoteProps>({
    position: kind === 'footnote' ? (position === 'pageBottom' ? undefined : position) : position === 'sectionEnd' ? position : undefined, format: format === (kind === 'footnote' ? 'decimal' : 'lowerRoman') ? undefined : format,
    start: start ? start + 1 : undefined, restart: restart === 'continuous' ? undefined : restart,
  });
  return Object.keys(props).length ? props : undefined;
}

// What stands below notes that go on on the next page. Here it is plain text.
export function readNotices(configurations: readonly XmlElement[]): NoteSeparators | undefined {
  const found = configurations.flatMap((element) => {
    const kind = element.attributes['text:note-class'], notice = textContent(child(element, NOTICE));
    return (kind === 'footnote' || kind === 'endnote') && notice ? [[kind, { notice: richText(notice) }] as const] : [];
  });
  return found.length ? Object.fromEntries(found) : undefined;
}
const NOTICE = 'text:note-continuation-notice-forward';
const plain = ({ blocks }: RichText): string => blocks.filter(isParagraph).map(({ content }) => content.map(({ text = '' }) => text).join('')).join(' ').trim();

export interface NoteNames { readonly anchor?: string | undefined; readonly symbol?: string | undefined; readonly text?: string | undefined } // styles, by their names in the file

export const writeNotesConfiguration = (kind: NoteKind, props: NoteProps = {}, { anchor, symbol, text }: NoteNames = {}, notice?: RichText): XmlElement =>
  xml('text:notes-configuration', {
    'text:note-class': kind, 'text:citation-style-name': symbol, 'text:citation-body-style-name': anchor, 'text:default-style-name': text,
    'style:num-format': writeNumberFormat(props.format ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman')), 'text:start-value': (props.start ?? 1) - 1,
    ...(kind === 'endnote' && props.position === 'sectionEnd' && { 'text:footnotes-position': 'section' }), // for Word, which reads and writes it. The standard has it for footnotes only
    ...(kind === 'footnote' && { 'text:footnotes-position': POSITIONS.write(props.position ?? 'pageBottom'), 'text:start-numbering-at': RESTARTS.write(props.restart ?? 'continuous') }),
  }, notice && plain(notice) ? xml(NOTICE, null, plain(notice)) : undefined);
