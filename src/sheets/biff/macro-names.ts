// What a name is that stands for a macro: attributes in SpreadsheetML, bits in xls and xlsb.
import type { XmlElement } from '../../core/package/xml.ts';
import { isYes } from '../xlsx/fields.ts';

const FUNCTION = 2, VISUAL_BASIC = 4, PROCEDURE = 8, GROUP = 6;
export const IS_MACRO = FUNCTION | PROCEDURE, OF_VISUAL_BASIC = FUNCTION | VISUAL_BASIC | PROCEDURE;
export const NEWER_FUNCTION = IS_MACRO | (14 << GROUP); // as Excel has it in xls, among the functions of users

// The two formats have different room for the number of the group that a function is in, and the last two bits elsewhere.
interface Bits { readonly groups: number; readonly published: number; readonly parameter: number }
export const XLS_NAMES: Bits = { groups: 0x3f, published: 0x2000, parameter: 0x4000 };
export const XLSB_NAMES: Bits = { groups: 0x1ff, published: 0x8000, parameter: 0x10000 };

export function nameAttributes(flags: number, shortcut: number, { groups, published, parameter }: Bits) {
  const yes = (flag: number): true | undefined => (flags & flag ? true : undefined), isBasic = yes(VISUAL_BASIC);
  return {
    function: yes(FUNCTION), vbProcedure: isBasic, xlm: isBasic ? undefined : yes(PROCEDURE),
    functionGroupId: (flags >> GROUP) & groups || undefined, shortcutKey: shortcut ? String.fromCharCode(shortcut) : undefined,
    publishToServer: yes(published), workbookParameter: yes(parameter),
  };
}

export function nameBits(attributes: XmlElement['attributes'], { groups, published, parameter }: Bits): { flags: number; shortcut: number } {
  const { functionGroupId, shortcutKey, publishToServer, workbookParameter } = attributes;
  const kinds = (isYes(attributes['function']) ? FUNCTION : 0) | (isYes(attributes['vbProcedure']) ? VISUAL_BASIC : 0);
  const isMacro = kinds !== 0 || isYes(attributes['xlm']);
  return {
    flags: kinds | (isMacro ? PROCEDURE | ((Number(functionGroupId ?? 0) & groups) << GROUP) : 0)
      | (isYes(publishToServer) ? published : 0) | (isYes(workbookParameter) ? parameter : 0),
    shortcut: isMacro ? (shortcutKey?.charCodeAt(0) ?? 0) & 0xff : 0,
  };
}
