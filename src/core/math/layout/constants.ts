// How far apart the parts of formulas stand, for fonts that do not say it themselves. The numbers are in ems. They were
// measured on pages that Word made with Cambria Math, so a formula takes as much room as it does in Word.
import type { MathConstants } from '../../fonts/math.ts';

const RULE = 0.0655;                       // how thick bars are

export const WORD_CONSTANTS: MathConstants = {
  scriptScale: 0.73, scriptScriptScale: 0.6, delimitedSubFormulaMinHeight: 1.4, displayOperatorMinHeight: 1.6, mathLeading: 0.146, axisHeight: 0.286,
  accentBaseHeight: 0.475, flattenedAccentBaseHeight: 0.66,
  subscriptShiftDown: 0.2, subscriptTopMax: 0.378, subscriptBaselineDropMin: 0.15,
  superscriptShiftUp: 0.371, superscriptShiftUpCramped: 0.305, superscriptBottomMin: 0.12, superscriptBaselineDropMax: 0.227,
  subSuperscriptGapMin: 0.158, superscriptBottomMaxWithSubscript: 0.38, spaceAfterScript: 0.04,
  upperLimitGapMin: RULE, upperLimitBaselineRiseMin: 0.24, lowerLimitGapMin: RULE, lowerLimitBaselineDropMin: 0.6,
  stackTopShiftUp: 0.458, stackTopDisplayStyleShiftUp: 0.757, stackBottomShiftDown: 0.371, stackBottomDisplayStyleShiftDown: 0.669,
  stackGapMin: 0.2, stackDisplayStyleGapMin: 0.3,
  stretchStackTopShiftUp: 0.24, stretchStackBottomShiftDown: 0.6, stretchStackGapAboveMin: RULE, stretchStackGapBelowMin: RULE,
  fractionNumeratorShiftUp: 0.586, fractionNumeratorDisplayStyleShiftUp: 0.757, fractionDenominatorShiftDown: 0.503,
  fractionDenominatorDisplayStyleShiftDown: 0.669, fractionNumeratorGapMin: RULE, fractionNumDisplayStyleGapMin: 0.125, fractionRuleThickness: RULE,
  fractionDenominatorGapMin: RULE, fractionDenomDisplayStyleGapMin: 0.125, skewedFractionHorizontalGap: 0.35, skewedFractionVerticalGap: RULE,
  overbarVerticalGap: 0.175, overbarRuleThickness: RULE, overbarExtraAscender: RULE,
  underbarVerticalGap: 0.175, underbarRuleThickness: RULE, underbarExtraDescender: RULE,
  radicalVerticalGap: RULE, radicalDisplayStyleVerticalGap: 0.15, radicalRuleThickness: RULE, radicalExtraAscender: RULE,
  radicalKernBeforeDegree: 0.06, radicalKernAfterDegree: -0.33, radicalDegreeBottomRaise: 0.65,
};

// What a font that is used in the place of Cambria Math is to have of that one: how far the parts of a fraction are from
// its bar, which is where the two are different enough to see it in the height of lines. Counted from the axis, for the
// signs of a font are drawn for its own.
const FROM_AXIS = { fractionNumeratorShiftUp: 1, fractionNumeratorDisplayStyleShiftUp: 1, stackTopShiftUp: 1, stackTopDisplayStyleShiftUp: 1,
  fractionDenominatorShiftDown: -1, fractionDenominatorDisplayStyleShiftDown: -1, stackBottomShiftDown: -1, stackBottomDisplayStyleShiftDown: -1 } as const;
const AS_THEY_ARE = ['scriptScale', 'scriptScriptScale', 'superscriptShiftUp', 'superscriptShiftUpCramped', 'subscriptShiftDown', 'mathLeading',
  'lowerLimitBaselineDropMin', 'upperLimitBaselineRiseMin', 'fractionNumDisplayStyleGapMin', 'fractionDenomDisplayStyleGapMin'] as const;

export function likeWord(own: MathConstants): MathConstants {
  const apart = own.axisHeight - WORD_CONSTANTS.axisHeight;
  return {
    ...own,
    ...Object.fromEntries(AS_THEY_ARE.map((name) => [name, WORD_CONSTANTS[name]])),
    ...Object.fromEntries(Object.entries(FROM_AXIS).map(([name, up]) => [name, WORD_CONSTANTS[name as keyof typeof FROM_AXIS] + up * apart])),
  };
}
