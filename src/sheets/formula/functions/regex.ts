// Regular expressions as spreadsheets write them (PCRE in Excel, ICU in LibreOffice), made into JavaScript's.
import { entryOf } from '../../../core/entries.ts';
import type { CellError } from '../../model.ts';
import { VALUE } from '../values.ts';

const CLASSES: Readonly<Record<string, string>> = {
  alpha: '\\p{L}', digit: '\\p{Nd}', alnum: '\\p{L}\\p{Nd}', upper: '\\p{Lu}', lower: '\\p{Ll}', space: '\\s', punct: '\\p{P}\\p{S}', xdigit: '0-9A-Fa-f', word: '\\w', blank: ' \\t',
};

export function regex(pattern: string, { ignoreCase = false, all = false }: { readonly ignoreCase?: boolean; readonly all?: boolean } = {}): RegExp | CellError {
  let flags = `u${all ? 'g' : ''}${ignoreCase ? 'i' : ''}`;
  const source = pattern
    .replace(/^\(\?([a-z]+)\)/, (_, letters: string) => {
      for (const letter of letters) if ('ims'.includes(letter) && !flags.includes(letter)) flags += letter;
      return '';
    })
    .replace(/\(\?P?<([A-Za-z_]\w*)>/g, '(?<$1>')
    .replace(/\[:(\w+):\]/g, (whole, name: string) => entryOf(CLASSES, name) ?? whole)
    .replace(/\\([AzZhR])/g, (_, letter: string) => ({ A: '^', z: '$', Z: '$', h: '[ \\t]', R: '(?:\\r\\n|\\n|\\r)' })[letter]!);
  for (const [text, options] of [[source, flags], [source, flags.replace('u', '')]] as const) {
    try {
      return new RegExp(text, options);
    } catch { /* with fewer rules, then */ }
  }
  return VALUE;
}
