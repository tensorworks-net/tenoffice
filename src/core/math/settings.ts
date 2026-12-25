// What a document says about all of its equations: m:mathPr, which Word keeps in the settings of the document.
import { entryOf } from '../entries.ts';
import { child, elements, parseXml, type XmlElement } from '../package/xml.ts';
import type { Justify } from './model.ts';
import { JUSTIFY } from './omml.ts';

export interface MathSettings {
  readonly font: string;
  readonly breakOperators: 'before' | 'after' | 'repeat';   // on which side of the operator a line is broken
  readonly breakSubtraction: '--' | '-+' | '+-';            // what a minus becomes that is repeated
  readonly smallFractions: boolean;                         // fractions in fractions are smaller also in lines of their own
  readonly display: boolean;                                // the margins below hold for equations in lines of their own
  readonly leftMargin: number;                              // points
  readonly rightMargin: number;
  readonly justify: Justify;                                // of those that do not say it themselves
  readonly wrapIndent: number;                              // of further lines
  readonly wrapRight: boolean;                              // further lines are aligned to the right instead
  readonly integralLimits: 'beside' | 'stacked';
  readonly otherLimits: 'beside' | 'stacked';
}

export const DEFAULT_SETTINGS: MathSettings = {
  font: 'Cambria Math', breakOperators: 'before', breakSubtraction: '--', smallFractions: false, display: true, leftMargin: 0, rightMargin: 0,
  justify: 'centerGroup', wrapIndent: 72, wrapRight: false, integralLimits: 'beside', otherLimits: 'stacked',
};

type Reader = (value: string | undefined) => Partial<MathSettings>;
const isOn = (value: string | undefined): boolean => !/^(0|off|false)$/i.test(value ?? '');
const twips = (value: string | undefined): number => (Number(value) || 0) / 20;
const LIMITS = { subSup: 'beside', undOvr: 'stacked' } as const;
const limits = (value: string | undefined): 'beside' | 'stacked' | undefined => LIMITS[value as keyof typeof LIMITS];

const READERS: Readonly<Record<string, Reader>> = {
  'm:mathFont': (value) => (value ? { font: value } : {}),
  'm:brkBin': (value) => ({ breakOperators: value === 'after' || value === 'repeat' ? value : 'before' }),
  'm:brkBinSub': (value) => ({ breakSubtraction: value === '-+' || value === '+-' ? value : '--' }),
  'm:smallFrac': (value) => ({ smallFractions: isOn(value) }),
  'm:dispDef': (value) => ({ display: isOn(value) }),
  'm:lMargin': (value) => ({ leftMargin: twips(value) }),
  'm:rMargin': (value) => ({ rightMargin: twips(value) }),
  'm:defJc': (value) => ({ justify: JUSTIFY.read(value === undefined ? {} : { 'm:val': value }) ?? 'centerGroup' }),
  'm:wrapIndent': (value) => ({ wrapIndent: twips(value) }),
  'm:wrapRight': (value) => ({ wrapRight: isOn(value) }),
  'm:intLim': (value) => ({ integralLimits: limits(value) ?? 'beside' }),
  'm:naryLim': (value) => ({ otherLimits: limits(value) ?? 'stacked' }),
};

function fromElement(source: XmlElement): MathSettings {
  let settings = DEFAULT_SETTINGS;
  for (const { name, attributes } of elements(source)) settings = { ...settings, ...entryOf(READERS, name)?.(attributes['m:val']) };
  if (settings.display) return settings;
  const { justify, leftMargin, rightMargin, wrapIndent, wrapRight } = DEFAULT_SETTINGS;
  return { ...settings, justify, leftMargin, rightMargin, wrapIndent, wrapRight };
}

const known = new Map<string, MathSettings>();
const MOST_KNOWN = 50;

// From the m:mathPr of a document, as an element or as the text a model keeps.
export function readMathSettings(source: XmlElement | string | undefined): MathSettings {
  if (source === undefined) return DEFAULT_SETTINGS;
  if (typeof source !== 'string') return fromElement(source);
  let settings = known.get(source);
  if (!settings) {
    settings = DEFAULT_SETTINGS;
    try {
      const root = parseXml(source);
      settings = readMathSettings(root.name === 'm:mathPr' ? root : child(root, 'm:mathPr'));
    } catch { /* damaged: as if there were none */ }
    if (known.size >= MOST_KNOWN) known.clear();
    known.set(source, settings);
  }
  return settings;
}
