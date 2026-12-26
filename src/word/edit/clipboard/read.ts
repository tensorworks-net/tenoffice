// What `writeFragment` has written. It is loaded when there is some of it.
import { fromBase64 } from '../../../core/base64.ts';
import { isRichText } from '../../../core/text/text.ts';
import { createDocument } from '../../create.ts';
import type { WordDocument } from '../../model.ts';
import { repair } from '../check.ts';
import { fits } from '../fits.ts';
import type { Fragment } from './copy.ts';

// Any page can put something on the clipboard that says it is of this type. Undefined if it is not.
export function readFragment(text: string): Fragment | undefined {
  let value: Partial<Fragment> & { readonly tenoffice?: number };
  try {
    value = JSON.parse(text) as typeof value;
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || value.tenoffice !== 1 || value.kind !== 'word' || !isRichText(value.body)) return undefined;
  const { tenoffice: _, kind: _kind, body, media = {}, ...rest } = value, base = createDocument('');
  const parts = Object.fromEntries(Object.entries(rest).filter(([key, part]) => Object.hasOwn(base, key) && typeof part === typeof base[key as keyof WordDocument] && part !== null));
  try {
    const document = createDocument(body, { ...parts, media: Object.fromEntries(Object.entries(media).map(([id, { data, ...file }]) => [id, { ...file, data: fromBase64(String(data)) }])) });
    const { kind: _word, ...all } = document;
    if (!fits([], all)) return undefined;
    repair(document); // it goes through all of it, and fails where one thing does not go with another. Pasting mends the rest
    return value.words === true ? { ...document, words: true } : document;
  } catch {
    return undefined;
  }
}
