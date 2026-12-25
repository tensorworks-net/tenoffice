// What stands in the text of a .ppt for things in a text that it has no record for: the characters that they show.
import type { TextField, TextMath } from '../../core/drawing/model.ts';
import { elements, parseXml, textContent, XmlError, type XmlElement } from '../../core/package/xml.ts';
import type { Embed } from '../../core/text/text.ts';

export function plainOf(embed: Embed | undefined): string {
  if (embed?.type === 'field') return (embed as TextField).text ?? '';
  return embed?.type === 'math' ? formulaText((embed as TextMath).omml) : '';
}

function formulaText(omml: string): string {
  const read = (element: XmlElement): string => (element.name === 'm:t' ? textContent(element) : [...elements(element)].map(read).join(''));
  try {
    return read(parseXml(omml));
  } catch (error) {
    if (error instanceof XmlError) return '';
    throw error;
  }
}
