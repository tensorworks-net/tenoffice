// What is called otherwise in Word 2003's XML than in the standard. Most of it differs only in how words are joined:
// `line-rule="at-least"` is lineRule="atLeast".
import { entryOf } from '../../core/entries.ts';
import { NUMBER_FORMATS } from '../doc/values.ts';

const camel = (name: string): string => name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

const ELEMENTS: Readonly<Record<string, string>> = {
  listPr: 'numPr', ilfo: 'numId', vmerge: 'vMerge', hmerge: 'hMerge', asianLayout: 'eastAsianLayout', textFlow: 'textDirection',
  listDef: 'abstractNum', list: 'num', ilst: 'abstractNumId', lsid: 'nsid', plt: 'multiLevelType', listStyleLink: 'numStyleLink', nfc: 'numFmt', listPicBullet: 'numPicBullet',
};
const ATTRIBUTES: Readonly<Record<string, string>> = {
  fareast: 'eastAsia', listDefId: 'abstractNumId', ilfo: 'numId', listPicBulletId: 'numPicBulletId', latentStyleCount: 'count', col: 'num',
};

// Whose w:val is somebody's text.
const FREE: ReadonlySet<string> = new Set(['pStyle', 'rStyle', 'tblStyle', 'name', 'aliases', 'basedOn', 'next', 'link', 'lvlText', 'lang', 'altName', 'styleLink', 'listStyleLink', 'attachedTemplate']);
// The attributes that say one of a few things.
const CHOICES: ReadonlySet<string> = new Set([
  'val', 'type', 'line-rule', 'h-rule', 'offset-from', 'leader', 'clear', 'wrap', 'x-align', 'y-align', 'v-anchor', 'h-anchor', 'drop-cap', 'hint', 'orient', 'restart', 'fmt',
  'vertAnchor', 'horzAnchor', 'tblpXSpec', 'tblpYSpec', 'display', 'z-order', 'chap-sep', 'combine-brackets', 'edit', 'relativeTo', 'alignment',
]);
const VALUES: Readonly<Record<string, string>> = { fareast: 'eastAsia', hairline: 'single' };
// Values of one element.
const SPECIAL: Readonly<Record<string, (value: string) => string | undefined>> = {
  nfc: (value) => NUMBER_FORMATS.read(Number(value)),
  tab: (value) => (value === 'list' ? 'num' : undefined),
  suff: (value) => value.toLowerCase(),
  plt: (value) => value[0]!.toLowerCase() + value.slice(1),
  family: (value) => value.toLowerCase(),
  pitch: (value) => value.toLowerCase(),
};

export const elementName = (name: string): string => entryOf(ELEMENTS, name) ?? camel(name);
export const attributeName = (name: string): string => entryOf(ATTRIBUTES, name) ?? camel(name);
export const attributeValue = (element: string, name: string, value: string): string => {
  if (!CHOICES.has(name) || (name === 'val' && FREE.has(element)) || !value) return value;
  return entryOf(SPECIAL, element)?.(value) ?? entryOf(VALUES, value) ?? (/^[a-z]+(-[a-z0-9]+)+$/.test(value) ? camel(value) : value);
};
