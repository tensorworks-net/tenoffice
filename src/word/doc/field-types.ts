// The numbers of the kinds of fields ([MS-DOC] 2.9.90), by the word that their code begins with.
const NAMES: Readonly<Record<number, string>> = {
  0x03: 'REF', 0x05: 'FTNREF', 0x06: 'SET', 0x07: 'IF', 0x08: 'INDEX', 0x0a: 'STYLEREF', 0x0c: 'SEQ', 0x0d: 'TOC', 0x0e: 'INFO', 0x0f: 'TITLE', 0x10: 'SUBJECT',
  0x11: 'AUTHOR', 0x12: 'KEYWORDS', 0x13: 'COMMENTS', 0x14: 'LASTSAVEDBY', 0x15: 'CREATEDATE', 0x16: 'SAVEDATE', 0x17: 'PRINTDATE', 0x18: 'REVNUM', 0x19: 'EDITTIME',
  0x1a: 'NUMPAGES', 0x1b: 'NUMWORDS', 0x1c: 'NUMCHARS', 0x1d: 'FILENAME', 0x1e: 'TEMPLATE', 0x1f: 'DATE', 0x20: 'TIME', 0x21: 'PAGE', 0x22: '=', 0x23: 'QUOTE',
  0x24: 'INCLUDE', 0x25: 'PAGEREF', 0x26: 'ASK', 0x27: 'FILLIN', 0x28: 'DATA', 0x29: 'NEXT', 0x2a: 'NEXTIF', 0x2b: 'SKIPIF', 0x2c: 'MERGEREC', 0x2d: 'DDE',
  0x2e: 'DDEAUTO', 0x2f: 'GLOSSARY', 0x30: 'PRINT', 0x31: 'EQ', 0x32: 'GOTOBUTTON', 0x33: 'MACROBUTTON', 0x34: 'AUTONUMOUT', 0x35: 'AUTONUMLGL', 0x36: 'AUTONUM',
  0x37: 'IMPORT', 0x38: 'LINK', 0x39: 'SYMBOL', 0x3a: 'EMBED', 0x3b: 'MERGEFIELD', 0x3c: 'USERNAME', 0x3d: 'USERINITIALS', 0x3e: 'USERADDRESS', 0x3f: 'BARCODE',
  0x40: 'DOCVARIABLE', 0x41: 'SECTION', 0x42: 'SECTIONPAGES', 0x43: 'INCLUDEPICTURE', 0x44: 'INCLUDETEXT', 0x45: 'FILESIZE', 0x46: 'FORMTEXT', 0x47: 'FORMCHECKBOX',
  0x48: 'NOTEREF', 0x49: 'TOA', 0x4b: 'MERGESEQ', 0x4f: 'AUTOTEXT', 0x50: 'COMPARE', 0x51: 'ADDIN', 0x53: 'FORMDROPDOWN', 0x54: 'ADVANCE', 0x55: 'DOCPROPERTY',
  0x57: 'CONTROL', 0x58: 'HYPERLINK', 0x59: 'AUTOTEXTLIST', 0x5a: 'LISTNUM', 0x5b: 'HTMLCONTROL', 0x5c: 'BIDIOUTLINE', 0x5d: 'ADDRESSBLOCK', 0x5e: 'GREETINGLINE', 0x5f: 'SHAPE',
};
const NUMBERS: ReadonlyMap<string, number> = new Map(Object.entries(NAMES).map(([number, name]) => [name, Number(number)]));
const UNKNOWN = 1, UNLISTED = ['XE', 'TC', 'RD', 'TA', 'PRIVATE'];

// Undefined for those that the list of a text's fields may not have ([MS-DOC] 2.8.25).
export function fieldType(instruction: string): number | undefined {
  const word = /^\s*(=|[A-Za-z]+)/.exec(instruction)?.[1]?.toUpperCase() ?? '';
  return UNLISTED.includes(word) ? undefined : NUMBERS.get(word) ?? UNKNOWN;
}
