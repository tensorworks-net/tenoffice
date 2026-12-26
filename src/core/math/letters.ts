// The letters of an equation in the order of the file, for where it cannot be laid out: nothing else of core/math has to be
// loaded for them.
import { entryOf } from '../entries.ts';

const TEXT = /<m:t(?:\s[^<>]*)?>([^<]*)<\/m:t>/g, ENTITY = /&(lt|gt|amp|quot|apos);/g;
const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export const equationLetters = (omml: string): string =>
  Array.from(omml.matchAll(TEXT), ([, text]) => text!.replace(ENTITY, (_, name: string) => entryOf(ENTITIES, name)!)).join('') || '\u25a1';
