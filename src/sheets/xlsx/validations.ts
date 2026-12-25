// What may be typed into cells: x:dataValidations, and x14:dataValidations for those whose lists are on other sheets.
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Validation } from '../model.ts';
import { COMPARISONS } from './conditions.ts';
import { escape, flag, plain, readFields, text, unless, words, unescape, writeFields, type Fields } from './fields.ts';
import { readFormula, writeFormula } from './formula.ts';

export const VALIDATIONS = '{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}';

const RULE: Fields<Validation> = {
  type: ['type', words(['any', 'whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom'], { any: 'none' })],
  operator: ['operator', unless(COMPARISONS, 'between')], allowBlank: ['allowBlank', flag],
  dropdown: ['showDropDown', { read: (value) => (value === '1' || value === 'true' ? false : undefined), write: (shows) => (shows ? undefined : '1') }], // it says the opposite of its name
  ime: ['imeMode', unless(plain, 'noControl')],
};
const ERROR: Fields<NonNullable<Validation['error']>> = {
  style: ['errorStyle', unless(words(['stop', 'warning', 'information']), 'stop')], show: ['showErrorMessage', flag], title: ['errorTitle', text], message: ['error', text],
};
const PROMPT: Fields<NonNullable<Validation['prompt']>> = { show: ['showInputMessage', flag], title: ['promptTitle', text], message: ['prompt', text] };

export function readValidations(sheet: XmlElement, extension: XmlElement | undefined): Validation[] {
  const read = (element: XmlElement, ranges: string, formulas: readonly (XmlElement | undefined)[]): Validation => {
    const error = readFields(element, ERROR), prompt = readFields(element, PROMPT);
    return {
      type: 'any', ...readFields(element, RULE), ranges,
      formulas: formulas.flatMap((formula) => { const source = unescape(textContent(formula)); return source ? [readFormula(source)] : []; }),
      ...(Object.keys(error).length && { error }), ...(Object.keys(prompt).length && { prompt }),
    };
  };
  return [
    ...[...elements(child(sheet, 'x:dataValidations'), 'x:dataValidation')].map((element) => read(element, attribute(element, 'sqref') ?? '', [child(element, 'x:formula1'), child(element, 'x:formula2')])),
    ...[...elements(child(extension, 'x14:dataValidations'), 'x14:dataValidation')].map((element) =>
      read(element, textContent(child(element, 'xm:sqref')).trim(), [child(element, 'x14:formula1', 'xm:f'), child(element, 'x14:formula2', 'xm:f')])),
  ].filter(({ ranges }) => ranges);
}

// Excel since 2010 takes formulas about other sheets here as well, so the extension is not needed for writing.
export function writeValidations(validations: readonly Validation[] = []): XmlElement | undefined {
  if (!validations.length) return undefined;
  return xml('x:dataValidations', { count: validations.length }, validations.map((validation) => {
    const { ranges, formulas, error, prompt, type } = validation, [first, second] = formulas.map((formula) => escape(writeFormula(formula)));
    return xml('x:dataValidation', { ...writeFields(validation, RULE), ...(type === 'any' && { type: undefined }), ...(error && writeFields(error, ERROR)), ...(prompt && writeFields(prompt, PROMPT)), sqref: ranges },
      first !== undefined && xml('x:formula1', null, first), second !== undefined && xml('x:formula2', null, second));
  }));
}
