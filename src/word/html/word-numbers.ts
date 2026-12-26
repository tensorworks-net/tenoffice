// What Word calls the kinds of numbers in its pages, and what they are in a document. Decimal ones are not said.
export const WORD_FORMATS: Readonly<Record<string, string>> = {
  bullet: 'bullet', 'alpha-lower': 'lowerLetter', 'alpha-upper': 'upperLetter', 'roman-lower': 'lowerRoman', 'roman-upper': 'upperRoman', 'arabic-leading-zero': 'decimalZero', image: 'bullet', none: 'none',
  ordinal: 'ordinal', 'text': 'cardinalText', 'ordinal-text': 'ordinalText', 'hebrew': 'hebrew1',
};
