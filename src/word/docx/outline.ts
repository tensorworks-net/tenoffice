// What has to be known about a part before its text can be read: which starts have an end, and the other way around. Files
// of other programs, and those that were cut and merged, have fields that never end and bookmarks that never began.
import { elements, type XmlElement } from '../../core/package/xml.ts';
import { chooseContent } from './alternates.ts';

export interface Outline {
  readonly fields: ReadonlySet<XmlElement>;            // the w:fldChar that belong to a whole field
  readonly hasFields: boolean;                         // there are some, whole or not
  readonly ends: ReadonlySet<string>;                  // 'w:bookmarkEnd 5', if it comes after its start
  readonly references: ReadonlyMap<string, XmlElement>; // the runs with the w:commentReference to each comment
  readonly shapeTypes: ReadonlyMap<string, XmlElement>; // the v:shapetype by id. One is good for all shapes after it
  readonly textBoxes: readonly XmlElement[];            // VML shapes. A box may link to one before it
}

const RANGES = new Set(['w:bookmark', 'w:commentRange', 'w:perm', 'w:moveFromRange', 'w:moveToRange']);
// A field begins and ends in the same one of these.
const TEXTS = new Set(['w:tc', 'w:txbxContent', 'w:footnote', 'w:endnote', 'w:comment', 'w:rt', 'w:rubyBase']);

export function outlineOf(root: XmlElement): Outline {
  const fields = new Set<XmlElement>(), starts = new Set<string>(), ends = new Set<string>(), references = new Map<string, XmlElement>(), shapeTypes = new Map<string, XmlElement>();
  const textBoxes: XmlElement[] = [];
  let hasFields = false;
  const visit = (element: XmlElement, open: XmlElement[][], active: boolean): void => {
    const choice = element.name === 'mc:AlternateContent' ? chooseContent(element).content : undefined;
    for (const inner of elements(element)) {
      const { name, attributes } = inner, id = attributes['w:id'];
      if (name === 'w:fldChar') {
        hasFields = true;
        const type = attributes['w:fldCharType'], parts = open.at(-1);
        if (type === 'begin') open.push([inner]);
        else if (type === 'separate' && parts?.length === 1) parts.push(inner);
        else if (type === 'end' && parts) for (const part of [...open.pop()!, inner]) fields.add(part);
      } else if (id !== undefined && RANGES.has(name.replace(/Start$|End$/, ''))) {
        if (name.endsWith('Start')) starts.add(`${name.slice(0, -5)}End ${id}`);
        else if (starts.has(`${name} ${id}`)) ends.add(`${name} ${id}`);
      } else if (id !== undefined && name === 'w:commentReference') references.set(id, element);
      else if (name === 'v:shapetype' && attributes['id']) shapeTypes.set(attributes['id'], inner);
      else if (active && name === 'v:textbox' && element.name !== 'v:shapetype') textBoxes.push(element);
      visit(inner, TEXTS.has(name) ? [] : open, active && (!choice || inner === choice));
    }
  };
  visit(root, [], true);
  return { fields, hasFields, ends, references, shapeTypes, textBoxes };
}
