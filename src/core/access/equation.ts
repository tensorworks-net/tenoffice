// An equation as it is spoken: "x squared". Nobody can read the signs of one letter by letter.
import { equationIn } from '../math/omml.ts';
import { toSpeech, type MathWords } from '../math/speech/index.ts';
import type { Rect } from '../paint/scene.ts';
import type { AccessNode } from './tree.ts';
import type { AccessWords } from './words.ts';

// `start` is where it is in its paragraph. A long one is in pieces, of which only the first speaks, for all of them.
export function equationNode(embed: { readonly omml: string }, start: number, box: Rect, words: AccessWords, mathWords?: MathWords): AccessNode | null {
  return Number.isInteger(start) ? { role: 'math', name: spoken(embed, words, mathWords), start, box } : null;
}

function spoken(embed: { readonly omml: string }, words: AccessWords, mathWords?: MathWords): string {
  try {
    return toSpeech(equationIn(embed), mathWords) || words.things.equation;
  } catch {
    return words.things.equation;          // a file may have anything
  }
}
