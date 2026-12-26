// The scripts that are set in syllables, by the rules that scripts.ts gives them.
import { shapeIndic, splitMatra } from './indic.ts';
import { shapeKhmer, shapeMyanmar, splitKhmer } from './khmer-myanmar.ts';
import { shapeUniversal, splitVowel } from './universal.ts';

export const SYLLABLES = {
  shape: { indic: shapeIndic, khmer: shapeKhmer, myanmar: shapeMyanmar, universal: shapeUniversal },
  // The parts of a vowel that is written on more than one side of its letter
  split: { indic: splitMatra, khmer: splitKhmer, myanmar: (): undefined => undefined, universal: splitVowel },
} as const;
