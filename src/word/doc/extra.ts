// Properties that the model has no place for are kept as the XML that .docx has for them, so that they are not lost on the
// way between the two formats. This is for those that are one element with one value.
import type { Reader } from '../../core/image/reader.ts';
import type { Codec } from './sprm.ts';

export function extra<P extends { readonly extra?: string }>(
  element: string, read: (value: Reader) => string | undefined, write: (word: string) => ArrayLike<number> | undefined,
): Codec<P> {
  const pattern = new RegExp(`<${element}(?: w:val="([^"]*)")?/>`);
  return {
    read(value, props) {
      const word = read(value), others = (props.extra ?? '').replace(pattern, '');
      if (word !== undefined) (props as { extra?: string }).extra = `${others}<${element} w:val="${word}"/>`;
    },
    write(props) {
      const found = pattern.exec(props.extra ?? '');
      return found ? write(found[1] ?? '1') : undefined;
    },
  };
}
export const extraFlag = <P extends { readonly extra?: string }>(element: string): Codec<P> =>
  extra<P>(element, (value) => (value.u8() ? '1' : '0'), (word) => [word === '0' ? 0 : 1]);

// What an attribute of kept XML says; '' if it is not there.
export const attributeOf = (tag: string, name: string): string =>
  (new RegExp(`\\bw:${name}="([^"]*)"`).exec(tag)?.[1] ?? '').replace(/&(?:(amp|lt|gt|quot)|#(\d{1,6}));/g, (_, entity: string | undefined, code: string) =>
    (entity ? { amp: '&', lt: '<', gt: '>', quot: '"' }[entity]! : String.fromCodePoint(Number(code))));
