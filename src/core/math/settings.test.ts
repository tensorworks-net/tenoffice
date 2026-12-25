import { expect, test } from 'vitest';
import { DEFAULT_SETTINGS, readMathSettings } from './settings.ts';

const settings = (properties: string) => readMathSettings(`<m:mathPr xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${properties}</m:mathPr>`);

test('what a document says of its equations, with lengths in points', () => {
  expect(settings('<m:mathFont m:val="STIX Two Math"/><m:brkBin m:val="after"/><m:brkBinSub m:val="-+"/><m:smallFrac/><m:lMargin m:val="720"/><m:defJc m:val="left"/><m:intLim m:val="undOvr"/>'))
    .toEqual({ ...DEFAULT_SETTINGS, font: 'STIX Two Math', breakOperators: 'after', breakSubtraction: '-+', smallFractions: true, leftMargin: 36, justify: 'left', integralLimits: 'stacked' });
});
test('margins and sides do not count if the document does not use them', () => {
  expect(settings('<m:lMargin m:val="720"/><m:defJc m:val="left"/><m:dispDef m:val="0"/>')).toEqual({ ...DEFAULT_SETTINGS, display: false });
});
test('without settings, and with damaged ones, all is as usual', () => {
  expect(readMathSettings(undefined)).toBe(DEFAULT_SETTINGS);
  expect(readMathSettings('<m:mathPr')).toBe(DEFAULT_SETTINGS);
  expect(settings('<m:defJc m:val="nowhere"/><m:lMargin m:val="wide"/>')).toEqual(DEFAULT_SETTINGS);
});
