// Whether a compound file is as [MS-CFB] demands. Windows, with whose code Office opens such a file, looks its streams up in
// a sorted tree and follows the chains of sectors; who reads all entries one after the other does not see what is wrong there.
import type { Tell } from './art.ts';
import { u16, u32 } from './values.ts';

const FREE = 0xffffffff, LAST = 0xfffffffe, FAT = 0xfffffffd, DIFAT = 0xfffffffc, NONE = 0xffffffff;
const STORAGE = 1, STREAM = 2, ROOT = 5, ENTRY = 128, MINI = 64, CUTOFF = 4096, IN_HEADER = 109;

export function checkCfb(file: Uint8Array, tell: Tell): void {
  const major = u16(file, 26), sector = 1 << u16(file, 30);
  if (u16(file, 28) !== 0xfffe || (major !== 3 && major !== 4) || sector !== (major === 3 ? 512 : 4096) || u16(file, 32) !== 6 || u32(file, 56) !== CUTOFF) { tell('The start of the compound file is not as it should be'); return; }
  if (major === 3 && u32(file, 40)) tell('A compound file of version 3 says how many sectors its directory has');
  const count = Math.ceil(file.length / sector) - 1, at = (number: number): number => (number + 1) * sector, number = (place: number, i: number): number => u32(file, at(place) + i * 4);

  // ---- which sectors list the others ----
  const perSector = sector / 4, fats = Array.from({ length: IN_HEADER }, (_, i) => u32(file, 76 + i * 4)), difats: number[] = [];
  for (let next = u32(file, 68); next < count && difats.length < count; next = number(next, perSector - 1)) {
    difats.push(next);
    fats.push(...Array.from({ length: perSector - 1 }, (_, i) => number(next, i)));
  }
  if (difats.length !== u32(file, 72)) tell('The sectors that list the FAT are not as many as is said', `${difats.length} for ${u32(file, 72)}`);
  const known = fats.filter((place) => place !== FREE);
  if (known.length !== u32(file, 44) || known.some((place) => place >= count)) { tell('The FAT does not have the sectors that it says', `${known.length} for ${u32(file, 44)}`); return; }
  const next = known.flatMap((place) => Array.from({ length: perSector }, (_, i) => number(place, i))), owner = new Map<number, string>();
  for (const [places, mark] of [[known, FAT], [difats, DIFAT]] as const) for (const place of places) { if (next[place] !== mark) tell('A sector of the FAT is not marked as one', place); owner.set(place, 'the FAT'); }

  // The sectors of one chain, each of which is in no other.
  const chain = (start: number, name: string): number[] => {
    const found: number[] = [];
    for (let place = start; place !== LAST; place = next[place]!) {
      if (place >= count || owner.has(place)) { tell('A chain of sectors runs into another one or out of the file', `${name}: ${place} of ${count}, ${owner.get(place)}`); break; }
      owner.set(place, name);
      found.push(place);
    }
    return found;
  };
  const directory = chain(u32(file, 48), 'the directory').flatMap((place) => Array.from({ length: sector / ENTRY }, (_, i) => file.subarray(at(place) + i * ENTRY, at(place) + (i + 1) * ENTRY)));
  const miniFat = chain(u32(file, 60), 'the small FAT'), nextMini = miniFat.flatMap((place) => Array.from({ length: perSector }, (_, i) => number(place, i))), miniOwner = new Set<number>();
  if (miniFat.length !== u32(file, 64)) tell('The small FAT does not have as many sectors as it says', `${miniFat.length} for ${u32(file, 64)}`);

  // ---- the directory ----
  const [root] = directory, seen = new Set<number>([0]);
  if (!root || root[66] !== ROOT) { tell('The directory does not begin with its root'); return; }
  const nameOf = (entry: Uint8Array): string => String.fromCharCode(...Array.from({ length: Math.max(0, u16(entry, 64) / 2 - 1) }, (_, i) => u16(entry, i * 2)));
  if (nameOf(root) !== 'Root Entry') tell('The root has another name', nameOf(root));
  const rootSize = u32(root, 120), pieces = chain(rootSize ? u32(root, 116) : LAST, 'the small sectors').length * (sector / MINI);
  if (rootSize % MINI || rootSize > pieces * MINI) tell('The small sectors do not have the length that is said', `${rootSize} for ${pieces}`);
  const upper = (name: string): string => name.replace(/[^]/g, (letter) => (letter.toUpperCase().length === 1 ? letter.toUpperCase() : letter));
  const isBefore = (a: string, b: string): boolean => (a.length === b.length ? upper(a) < upper(b) : a.length < b.length);
  // All entries of a storage in order. That as many black ones stand above each end of the tree is not asked: Word's own have not.
  const walk = (place: number, names: string[], isRedAbove: boolean): void => {
    if (place === NONE) return;
    const entry = directory[place];
    if (!entry || seen.has(place)) { tell('The tree of a storage goes in a circle or out of the directory', place); return; }
    seen.add(place);
    const kind = entry[66]!, size = u32(entry, 120), start = u32(entry, 116), isRed = entry[67] === 0, name = nameOf(entry);
    walk(u32(entry, 68), names, isRed);
    names.push(name);
    if (u16(entry, 64) < 4 || u16(entry, 64) > 64 || u16(entry, u16(entry, 64) - 2) || /[/\\:!]/.test(name)) tell('A name is not one that an entry may have', name);
    if (isRed && isRedAbove) tell('A red entry stands below a red one', name);
    if (kind === STREAM) {
      if (u32(entry, 76) !== NONE) tell('A stream has entries', name);
      if (size >= CUTOFF) { const found = chain(start, name).length; if (found !== Math.ceil(size / sector)) tell('A stream does not have as many sectors as it needs', `${name}: ${found} for ${size}`); }
      else {
        let found = 0;
        for (let mini = size ? start : LAST; mini !== LAST; mini = nextMini[mini]!, found++) {
          if (mini >= pieces || miniOwner.has(mini)) { tell('A chain of small sectors runs into another one or out of the file', name); break; }
          miniOwner.add(mini);
        }
        if (found !== Math.ceil(size / MINI)) tell('A stream does not have as many small sectors as it needs', `${name}: ${found} for ${size}`);
      }
    } else if (kind === STORAGE) inside(place);
    else tell('An entry is neither a storage nor a stream', kind);
    walk(u32(entry, 72), names, isRed);
  };
  const inside = (place: number): void => {
    const names: string[] = [];
    walk(u32(directory[place]!, 76), names, false);
    if (names.some((name, i) => i > 0 && !isBefore(names[i - 1]!, name))) tell('The entries of a storage are not in order', names.join(' '));
  };
  inside(0);
  directory.forEach((entry, place) => { if (entry[66] && !seen.has(place)) tell('An entry of the directory is in no storage', nameOf(entry)); });
}
