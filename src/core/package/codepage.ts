// Windows code pages, by whose numbers the binary formats and RTF say how their text is encoded.

const ENCODINGS: Readonly<Record<number, string>> = {
  437: 'windows-1252', 850: 'windows-1252',  // DOS: alike in ASCII only, but browsers have no decoder for them
  866: 'ibm866', 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1361: 'euc-kr',
  1200: 'utf-16le', 1201: 'utf-16be', 10000: 'macintosh', 10007: 'x-mac-cyrillic', 20127: 'windows-1252', 20866: 'koi8-r', 21866: 'koi8-u',
  20932: 'euc-jp', 50220: 'iso-2022-jp', 51932: 'euc-jp', 51936: 'gbk', 51949: 'euc-kr', 54936: 'gb18030', 65001: 'utf-8',
  32768: 'macintosh', 32769: 'windows-1252', // Excel's own numbers, for the Mac and for Windows
};

// The name TextDecoder has for a code page. What is unknown passes for Western.
export function encodingOf(codepage: number): string {
  if (codepage >= 1250 && codepage <= 1258) return `windows-${codepage}`;
  if (codepage >= 28592 && codepage <= 28606 && codepage !== 28602) return `iso-8859-${codepage - 28590}`;
  return ENCODINGS[codepage] ?? 'windows-1252';
}

export const decodeText = (data: Uint8Array, codepage: number): string => new TextDecoder(encodingOf(codepage), { ignoreBOM: true }).decode(data);
