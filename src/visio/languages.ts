// Visio can distinguish a language from its regional variants. Other Office
// formats generally want a concrete locale, even when given just a language.
// MS-VSDX 2.5.9.8–9. Most neutral LCIDs are the low ten bits of a regional one.
import { languageId as regionalId, languageTag as regionalTag } from '../core/text/languages.ts';
import type { VisioDocument } from './model.ts';

const NEUTRAL: Readonly<Record<number, string>> = {
  0x0000: 'x-none',
  0x0004: 'zh-Hans', 0x0014: 'no', 0x003c: 'ga', 0x641a: 'bs-Cyrl', 0x681a: 'bs-Latn', 0x6c1a: 'sr-Cyrl',
  0x701a: 'sr-Latn', 0x703b: 'smn', 0x742c: 'az-Cyrl', 0x743b: 'sms', 0x7804: 'zh', 0x7814: 'nn', 0x781a: 'bs',
  0x782c: 'az-Latn', 0x783b: 'sma', 0x7843: 'uz-Cyrl', 0x7850: 'mn-Cyrl', 0x785d: 'iu-Cans', 0x7c04: 'zh-Hant',
  0x7c14: 'nb', 0x7c1a: 'sr', 0x7c28: 'tg-Cyrl', 0x7c2e: 'dsb', 0x7c3b: 'smj', 0x7c43: 'uz-Latn',
  0x7c50: 'mn-Mong', 0x7c5d: 'iu-Latn', 0x7c5f: 'tzm-Latn', 0x7c68: 'ha-Latn',
};
const ids = new Map(Object.entries(NEUTRAL).map(([id, tag]) => [tag.toLowerCase(), Number(id)]));

export function languageTag(id: number, section?: string): string | undefined {
  // Visio saves a property with no language as 0 in VSD and x-none in VSDX.
  // Other cells, including the document and default style, can have a numeric zero of their own.
  if (id === 0 && section !== 'Property') return undefined;
  if (!Number.isInteger(id) || id < 0 || id > 0xffff) return undefined;
  const special = NEUTRAL[id];
  if (special) return special;
  const tag = regionalTag(id);
  if (id < 0x400) return tag?.split('-')[0];
  // Don't turn an unknown sublanguage into a different regional code on save.
  return tag && regionalId(tag) === id ? tag : undefined;
}

export function languageId(tag: string): number | undefined {
  const key = tag.toLowerCase(), special = ids.get(key);
  if (special !== undefined) return special;
  const id = regionalId(tag);
  return id && key.length <= 3 && languageTag(id & 0x3ff) === key ? id & 0x3ff : id;
}

// MS-VSDX 2.4.4.88 stores the same language on the document sheet and in the core properties.
// Older formats only have the cell. Fill in the missing copy without replacing either explicit choice.
export function withDocumentLanguage(drawing: VisioDocument): VisioDocument {
  const { sheet, properties } = drawing, cell = sheet?.cells['DocLangID'], value = cell?.value;
  const language = !cell ? properties.language : typeof value === 'number' ? languageTag(value) : value;
  if (!language || (value === language && properties.language)) return drawing;
  return {
    ...drawing,
    ...(!properties.language && { properties: { ...properties, language } }),
    ...(value !== language && { sheet: { sections: {}, ...sheet, cells: { ...sheet?.cells, DocLangID: { ...cell, value: language } } } }),
  };
}
