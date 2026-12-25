// What text and paragraphs are like if nobody says anything: saying so is only of use against something else.
export const NOTHING: Readonly<Record<string, unknown>> = {
  bold: false, boldComplex: false, italic: false, italicComplex: false, underline: 'none', strike: 'none', caps: 'none', script: 'normal', raise: 0, spacing: 0, scale: 1, kerning: 0, hidden: false, rtl: false, noProof: false,
  color: { auto: true },
  align: 'start', indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, keepWithNext: false, keepLines: false, pageBreakBefore: false, widowControl: true, outlineLevel: 9,
};
