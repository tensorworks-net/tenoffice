// Lines or pieces as one text, if there can be such a text: a small file that says the same long thing in a hundred thousand
// cells becomes a very large one in a format that has to say it each time.
import { DocumentError } from '../error.ts';

const LONGEST = 2 ** 28;                    // texts in browsers cannot be much longer

export function joined(pieces: readonly string[], between = ''): string {
  let length = 0;
  for (const piece of pieces) length += piece.length + between.length;
  if (length > LONGEST) throw new DocumentError('unsupported', 'It is too much for a file of this format');
  return pieces.join(between);
}
