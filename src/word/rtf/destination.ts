// What the groups of a file are for: text, a table of fonts, the bytes of a picture.
import type { Hyperlink } from '../../core/text/properties.ts';
import type { RawCharacter } from './character.ts';
import type { RawParagraph } from './paragraph.ts';
import { ByteBuffer } from './scanner.ts';
import type { RawSection } from './section.ts';
import type { Story } from './story.ts';

// A destination is asked for each word whether it knows it.
export interface Destination {
  readonly word?: (name: string, value: number | undefined) => boolean | void; // false: it does not
  readonly text?: (text: string) => void;
  readonly open?: () => Destination | undefined;                               // for a group within that has not said what it is
  readonly close?: (group: Group) => void;                                     // when the group has been left
  readonly data?: ByteBuffer;                                                  // its text is bytes in hexadecimal digits
  readonly codepage?: () => number | undefined;                                // of its text, if not that of the font
  readonly isName?: boolean;                                                   // its text is in no font: a name, or what the document says of itself
  readonly symbols?: boolean;                                                  // its text is shown: that in a font of symbols is no words
}

export interface Group {
  destination: Destination;
  own: boolean;                            // this group chose the destination, not one around it
  character: RawCharacter;
  paragraph: RawParagraph;
  section: Partial<RawSection>;
  ownsCharacter: boolean;                  // nobody else holds the object, so it may be changed
  ownsParagraph: boolean;
  ownsSection: boolean;
  story: Story;
  link?: Hyperlink | undefined;            // it is inside of
  shapeField?: { isFilled: boolean } | undefined; // the result of a SHAPE field, and whether its shape has come
  fallback: number;                        // how many characters stand for a \u in old readers
}

// A destination whose text is one string.
export const capture = (done: (text: string, group: Group) => void, codepage?: () => number | undefined): Destination => {
  let all = '';
  return { text: (text) => { all += text; }, word: () => false, close: (group) => done(all, group), isName: true, ...(codepage && { codepage }) };
};
export const captureData = (done: (bytes: Uint8Array<ArrayBuffer>) => void): Destination => {
  const data = new ByteBuffer();
  return { data, word: () => false, close: () => done(data.take()) };
};
