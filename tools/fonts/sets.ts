// The sets of characters in the index of a font pack. A hundred fonts have a hundred slightly different alphabets, which
// would make the index ten times as large as it has to be, so what is nearly alike is made alike: a font may be said to have
// some characters that it does not have. Those are then asked of it in vain, and found in another font a moment later.
import { writeSet } from '../../src/core/fonts/pack.ts';
import { isRare, type Piece } from './pieces.ts';

interface Group { readonly name: string; readonly base: Group | undefined; readonly characters: Set<number>; least: number; number: number }

const RARE_CHINESE = 0x20000;

const isAssigned = (code: number): boolean => !/\p{Cn}/u.test(String.fromCodePoint(code));
const count = (codes: Iterable<number>, test: (code: number) => boolean): number => {
  let found = 0;
  for (const code of codes) if (test(code)) found++;
  return found;
};
const mayMiss = (name: string, size: number): number => Math.max(3, Math.ceil(size / (isRare(name) ? 2 : 6)));

// The sets as the index has them, and for each font which of its pieces has which.
export function setsOf(fonts: readonly (readonly Piece[])[]): { sets: string[]; covers: Record<string, number>[] } {
  const groups: Group[] = [], names = [...new Set(fonts.flatMap((pieces) => pieces.map(({ name }) => name)))];
  const found = new Map<Piece, Group>();
  const baseOf = (pieces: readonly Piece[], { includes }: Piece): Piece | undefined => pieces.find(({ name }) => name === includes);
  // Pieces that others include come before those, in each font and so here.
  const inOrder = fonts.flatMap((pieces) => pieces.map((piece) => ({ piece, base: baseOf(pieces, piece) })))
    .sort((a, b) => names.indexOf(a.piece.name) - names.indexOf(b.piece.name) || b.piece.characters.size - a.piece.characters.size);
  const isReady = ({ base }: (typeof inOrder)[number]): boolean => !base || found.has(base);
  for (let left = inOrder; left.length;) {
    for (const { piece, base } of left.filter(isReady)) {
      const under = base && found.get(base), { name, characters } = piece;
      let group = groups.find((group) => group.name === name && group.base === under
        && group.characters.size + count(characters, (code) => !group.characters.has(code)) - Math.min(group.least, characters.size) <= mayMiss(name, characters.size));
      if (!group) groups.push((group = { name, base: under, characters: new Set(), least: Infinity, number: groups.length }));
      for (const code of characters) group.characters.add(code);
      group.least = Math.min(group.least, characters.size);
      found.set(piece, group);
    }
    left = left.filter(({ piece }) => !found.has(piece));
  }
  // What lies between two characters may be said to be there too if it does not exist, or is in an earlier piece of all, or
  // is little and rare. Of the rare Chinese characters no more is said than from where to where they are in each file.
  const earlier = (group: Group): ReadonlySet<number> => {
    const fontsWith = fonts.filter((pieces) => pieces.some((piece) => found.get(piece) === group));
    return fontsWith.map((pieces) => new Set(pieces.slice(0, pieces.findIndex((piece) => found.get(piece) === group)).flatMap(({ characters }) => [...characters])))
      .reduce((all, some) => new Set([...all].filter((code) => some.has(code))));
  };
  const sets = groups.map((group) => {
    const known = earlier(group), most = isRare(group.name) ? 12 : 0;
    return writeSet(group.characters, group.base?.number, (first, last) => {
      if (most && first > RARE_CHINESE) return true;
      for (let code = first, missing = 0; code <= last; code++) if (!known.has(code) && isAssigned(code) && ++missing > most) return false;
      return true;
    });
  });
  return { sets, covers: fonts.map((pieces) => Object.fromEntries(pieces.map((piece) => [piece.name, found.get(piece)!.number]))) };
}
