// How the letters of Arabic, Syriac and their like join: each takes the form for its place in the word.
import { JOINING_TYPE } from '../text/unicode/data.ts';
import { lookup } from '../text/unicode/table.ts';

const joiningType = lookup(JOINING_TYPE);
const RIGHT = 1, LEFT = 2, DUAL = 3, CAUSING = 4, TRANSPARENT = 5; // places in JOINING_TYPE.values

const FORMS = { isol: new Set(['isol']), fina: new Set(['fina']), medi: new Set(['medi']), init: new Set(['init']) } as const;
export const JOINED_FORMS = ['isol', 'fina', 'medi', 'init'] as const;

// Whether the letters before and after a place in a text join. Marks on them do not part them.
export function joins(text: string, at: number): boolean {
  let before = at - 1, after = at;
  while (before >= 0 && joiningType(text.charCodeAt(before)) === TRANSPARENT) before--;
  while (after < text.length && joiningType(text.charCodeAt(after)) === TRANSPARENT) after++;
  if (before < 0 || after >= text.length) return false;
  const first = joiningType(text.charCodeAt(before)), second = joiningType(text.charCodeAt(after));
  return (first === DUAL || first === LEFT || first === CAUSING) && (second === DUAL || second === RIGHT || second === CAUSING);
}

// For each character the feature with its form, or undefined for one that has none.
export function joinedForms(codes: readonly number[]): (ReadonlySet<string> | undefined)[] {
  const before = new Array<boolean>(codes.length).fill(false), after = new Array<boolean>(codes.length).fill(false);
  const types = codes.map(joiningType);
  let previous = -1;
  for (let i = 0; i < codes.length; i++) {
    const type = types[i]!;
    if (type === TRANSPARENT) continue;
    const leads = previous >= 0 && (types[previous] === DUAL || types[previous] === LEFT || types[previous] === CAUSING);
    if (leads && (type === DUAL || type === RIGHT || type === CAUSING)) after[previous] = before[i] = true;
    previous = i;
  }
  return types.map((type, i) => (type === TRANSPARENT ? undefined : before[i] ? (after[i] ? FORMS.medi : FORMS.fina) : after[i]
    ? FORMS.init : FORMS.isol));
}
