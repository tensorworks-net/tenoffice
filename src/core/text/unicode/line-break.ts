// Where a line may end: the Unicode line breaking algorithm, UAX #14, and what office applications do otherwise.
import { EAST_ASIAN_WIDTH, LINE_BREAK } from './data.ts';
import { lookup } from './table.ts';

export const lineBreakClassOf = lookup(LINE_BREAK);
export const isWide = lookup(EAST_ASIAN_WIDTH); // 1 for the characters of East Asia, full or half width

type ClassName = (typeof LINE_BREAK.values)[number];
// The number that stands for each class, by its name in UAX #14.
export const LINE_CLASS = Object.fromEntries(LINE_BREAK.values.map((name, i) => [name, i])) as Record<ClassName, number>;
const oneOf = (...names: ClassName[]): Uint8Array => {
  const members = new Uint8Array(LINE_BREAK.values.length);
  for (const name of names) members[LINE_CLASS[name]] = 1;
  return members;
};

const { AL, HL, NU, SP, CM, ZWJ, OP, SY, QI, QF, HY, HH, B2, GL, WJ, ZW, IS, PR, PO, SA, RI, CB, CR, LF, CP, EM, NS, BB, IN, VI, VF,
  AP } = LINE_CLASS;
const END = AL;                                                    // stands where there is no character
const hardBreak = oneOf('BK', 'CR', 'LF', 'NL');
const noBase = oneOf('BK', 'CR', 'LF', 'NL', 'SP', 'ZW');          // a combining mark does not combine with these (LB9)
const letter = oneOf('AL', 'HL', 'DC', 'XA');
const hyphen = oneOf('HY', 'HH');
const quote = oneOf('QU', 'QI', 'QF');
const prefix = oneOf('PR', 'PO');
const closed = oneOf('CL', 'CP');
const ideograph = oneOf('ID', 'XP', 'EB', 'EM');
const emojiBase = oneOf('EB', 'XP', 'XA');
const syllable = oneOf('JL', 'JV', 'JT', 'H2', 'H3');
const brahmic = oneOf('AK', 'DC', 'AS'), brahmicStart = oneOf('AK', 'DC');
const neverFirst = oneOf('CL', 'CP', 'EX', 'SY');                  // LB13
const neverFirstLater = oneOf('BA', 'HH', 'HY', 'NS', 'CJ');       // LB21
const beforeOpenQuote = oneOf('BK', 'CR', 'LF', 'NL', 'OP', 'QU', 'QI', 'QF', 'GL', 'SP', 'ZW');                            // LB15a
// LB15b
const afterCloseQuote = oneOf('SP', 'GL', 'WJ', 'CL', 'QU', 'QI', 'QF', 'CP', 'EX', 'IS', 'SY', 'BK', 'CR', 'LF', 'NL', 'ZW');
const beforeWordHyphen = oneOf('BK', 'CR', 'LF', 'NL', 'SP', 'ZW', 'CB', 'GL');                                             // LB20a
const breaksBeforeGlue = oneOf('SP', 'HY', 'HH');                  // LB12a, as the test file has it: the annex has BA too
const jamo: readonly (readonly [Uint8Array, Uint8Array])[] = [     // LB26
  [oneOf('JL'), oneOf('JL', 'JV', 'H2', 'H3')], [oneOf('JV', 'H2'), oneOf('JV', 'JT')], [oneOf('JT', 'H3'), oneOf('JT')],
];

export const MAY_BREAK = 1, MUST_BREAK = 2;

export interface LineBreakOptions {
  // Says otherwise what class a character has.
  readonly classOf?: (codePoint: number, index: number) => number;
}

// For every UTF-16 unit whether a line may end before it (MAY_BREAK), or has to (MUST_BREAK).
export function lineBreaks(text: string, { classOf = lineBreakClassOf }: LineBreakOptions = {}): Uint8Array {
  const breaks = new Uint8Array(text.length);
  // The characters without the marks that combine with them (LB9): class, place in the text, whether it is wide, and
  // whether a joiner holds it to the one before (LB8a).
  const classes: number[] = [], places: number[] = [], wide: number[] = [], joined: boolean[] = [];
  let afterJoiner = false;
  for (let i = 0; i < text.length; i++) {
    const at = i, code = text.codePointAt(i)!;
    if (code > 0xffff) i++;
    let type = classOf(code, at);
    const joiner = type === ZWJ;
    if (type === CM || joiner) {
      if (classes.length && !noBase[classes.at(-1)!]) { afterJoiner = joiner; continue; }
      type = AL;                                                   // LB10
    } else if (type === SA) type = AL;
    classes.push(type);
    places.push(at);
    wide.push(joiner ? 0 : isWide(code));
    joined.push(afterJoiner);
    afterJoiner = joiner;
  }

  const count = classes.length;
  let solid = -1;            // the last character that is not a space
  let regional = 0;          // how many regional indicators in a row
  let number = 0;            // 1: in NU (SY | IS)*, 2: after the bracket that closes it (LB25)
  for (let i = 1; i < count; i++) {
    const a = classes[i - 1]!, b = classes[i]!;
    if (a !== SP) solid = i - 1;
    regional = a === RI ? regional + 1 : 0;
    number = a === NU ? 1 : number === 1 ? ((a === SY || a === IS) ? 1 : closed[a] ? 2 : 0) : 0;
    breaks[places[i]!] = letter[a] && letter[b] && !joined[i] ? 0 : boundary(i, a, b);
  }
  return breaks;

  function boundary(i: number, a: number, b: number): number {
    if (hardBreak[a]) return a === CR && b === LF ? 0 : MUST_BREAK;                     // LB4, LB5
    if (hardBreak[b] || b === SP || b === ZW) return 0;                                 // LB6, LB7
    const before = solid < 0 ? END : classes[solid]!;                                   // across spaces
    if (before === ZW && solid >= 0) return MAY_BREAK;                                  // LB8
    if (joined[i] || b === WJ || a === WJ || a === GL) return 0;                        // LB8a, LB11, LB12
    if (b === GL && !breaksBeforeGlue[a]) return 0;                                     // LB12a
    if (neverFirst[b] || (before === OP && solid >= 0)) return 0;                       // LB13, LB14
    const next = i + 1 < count ? classes[i + 1]! : -1;
    if (before === QI && solid >= 0 && (solid === 0 || beforeOpenQuote[classes[solid - 1]!])) return 0; // LB15a
    if (b === QF && (next < 0 || afterCloseQuote[next])) return 0;                      // LB15b
    if (a === SP && b === IS && next === NU) return MAY_BREAK;                          // LB15c
    if (b === IS) return 0;                                                             // LB15d
    if (closed[before] && solid >= 0 && (b === NS || b === LINE_CLASS.CJ)) return 0;                             // LB16
    if (before === B2 && b === B2) return 0;                                            // LB17
    if (a === SP) return MAY_BREAK;                                                     // LB18
    if ((quote[b] && b !== QI) || (quote[a] && a !== QF)) return 0;                     // LB19
    if (quote[b] && (!wide[i - 1] || next < 0 || !wide[i + 1])) return 0;               // LB19a
    if (quote[a] && (!wide[i] || i < 2 || !wide[i - 2])) return 0;
    if (a === CB || b === CB) return MAY_BREAK;                                         // LB20
    const earlier = i > 1 ? classes[i - 2]! : -1;
    if (hyphen[a] && letter[b] && (earlier < 0 || beforeWordHyphen[earlier])) return 0; // LB20a
    if (neverFirstLater[b] || a === BB) return 0;                                       // LB21
    if (earlier === HL && hyphen[a] && b !== HL) return 0;                              // LB21a
    if (a === SY && b === HL) return 0;                                                 // LB21b
    if (b === IN) return 0;                                                             // LB22
    if ((letter[a] && b === NU) || (a === NU && letter[b])) return 0;                   // LB23
    if ((a === PR && ideograph[b]) || (ideograph[a] && b === PO)) return 0;             // LB23a
    if ((prefix[a] && letter[b]) || (letter[a] && prefix[b])) return 0;                 // LB24
    if (number && prefix[b]) return 0;                                                  // LB25
    if (prefix[a] && (b === NU || (b === OP && (next === NU || (next === IS && classes[i + 2] === NU))))) return 0;
    if (b === NU && (number === 1 || a === HY || a === IS)) return 0;
    if (jamo.some(([left, right]) => left[a] && right[b])) return 0;                    // LB26
    if ((syllable[a] && b === PO) || (a === PR && syllable[b])) return 0;               // LB27
    if (letter[a] && letter[b]) return 0;                                               // LB28
    if ((a === AP && brahmic[b]) || (brahmic[a] && (b === VF || b === VI))) return 0;   // LB28a
    if (a === VI && brahmicStart[b] && earlier >= 0 && brahmic[earlier]) return 0;
    if (brahmic[a] && brahmic[b] && next === VF) return 0;
    if (a === IS && letter[b]) return 0;                                                // LB29
    if ((letter[a] || a === NU) && b === OP && !wide[i]) return 0;                      // LB30
    if (a === CP && !wide[i - 1] && (letter[b] || b === NU)) return 0;
    if (a === RI && b === RI && regional % 2 === 1) return 0;                           // LB30a
    if (emojiBase[a] && b === EM) return 0;                               // LB30b
    return MAY_BREAK;                                                                   // LB31
  }
}
