// Regular expressions that take forever for some texts: those of the sources, each tried with what it looks for, repeated.
// Twice the text may take twice as long, not four times.
import { relative, resolve } from 'node:path';
import { type Node, SyntaxKind } from 'typescript/ast';
import { API } from 'typescript/sync';

const root = resolve(import.meta.dirname, '../..');

export interface Pattern { readonly pattern: RegExp; readonly text: string; readonly places: string[] }
export interface Attack { readonly before: string; readonly again: string; readonly after: string }

export function patternsOf(isOurs: (path: string) => boolean = () => true): Pattern[] {
  const api = new API({ cwd: root }), found = new Map<string, string[]>();
  try {
    const { program } = api.createSnapshot({ openProjects: [`${root}/tsconfig.json`] }).getProjects()[0]!;
    for (const name of program.getSourceFileNames()) {
      const path = relative(root, name);
      if (!path.startsWith('src/') || /\.test\.ts$|testing\.ts$/.test(path) || !isOurs(path)) continue;
      const file = program.getSourceFile(name)!;
      const visit = (node: Node): void => {
        if (node.kind === SyntaxKind.RegularExpressionLiteral) {
          const text = file.text.slice(node.pos, node.end).trim(), places = found.get(text) ?? [];
          places.push(`${path}:${file.text.slice(0, node.end).split('\n').length}`);
          found.set(text, places);
        }
        node.forEachChild(visit);
      };
      visit(file);
    }
  } finally { api.close(); }
  return [...found].map(([text, places]) => ({ pattern: new RegExp(text.slice(1, text.lastIndexOf('/')), text.slice(text.lastIndexOf('/') + 1)), text, places }));
}

const CLASSES: Readonly<Record<string, string>> = { s: ' ', S: 'a', d: '0', D: 'a', w: 'a0', W: ' ', t: '\t', n: '\n', r: '\r', v: '\v', f: '\f', p: 'a0', P: ' ' };
// One escape, a class of characters in brackets, the beginning of a group, how often something may be there, a letter.
const TOKEN = /\\(?:u\{?([0-9a-fA-F]{4,6})\}?|x([0-9a-fA-F]{2})|[pP]\{[^}]*\}|([^]))|\[(\^?)((?:\\[^]|[^\]\\])*)\]|\((?:\?(?:<?[=!]|:|<\w+>))?|[)|^$]|[*+?]|\{\d+,?\d*\}|([^])/gu;

// What a pattern looks for: its letters, one of each class, and its words.
export function lettersOf(source: string): { letters: Set<string>; words: Set<string> } {
  const letters = new Set<string>(), words = new Set<string>();
  let word = '';
  const end = (): void => { if (word.length > 1) words.add(word); word = ''; };
  const add = (text: string): void => { for (const letter of text) letters.add(letter); };
  for (const [all, long, short, escaped, not, inside, letter] of source.matchAll(TOKEN)) {
    const known = long ?? short, one = known !== undefined ? String.fromCodePoint(Number.parseInt(known, 16)) : escaped !== undefined && !/[a-zA-Z\d]/.test(escaped) ? escaped : letter !== '.' ? letter : undefined;
    if (one !== undefined) { add(one); word += one; continue; }
    end();
    if (inside !== undefined) { const own = lettersOf(inside.replace(/(.)-(?=.)/gu, '$1')); if (not) add('a'); add([...own.letters].slice(0, 12).join('')); }
    else if (all.startsWith('\\')) add(CLASSES[escaped ?? all[1]!] ?? '');
    else if (letter === '.') add('a');
  }
  end();
  return { letters, words };
}

// Letters that no part of the pattern tells apart do the same: one of them is enough.
function different(letters: Iterable<string>, { source, flags }: RegExp): string[] {
  const parts = [...source.matchAll(TOKEN)].filter(([all, , , , , inside, letter]) => inside !== undefined || letter !== undefined || (all[0] === '\\' && !/^\\[bBk\d]/.test(all)))
    .map(([all]) => new RegExp(all, flags.replace(/[gy]/g, '')));
  return [...new Map([...letters].map((letter) => [parts.map((part) => Number(part.test(letter))).join(''), letter])).values()];
}

export function attacksOn(pattern: RegExp, isThorough: boolean): Attack[] {
  const { source } = pattern, { letters, words } = lettersOf(source), units = [...different(letters, pattern).slice(0, 24), ...[...words].filter((word) => word.length < 24).slice(0, 10)];
  const ends = ['\u0001', ...(/\.(?!\))|\$/.test(source) ? ['\n\u0001'] : [])];
  const pairs = isThorough ? units.flatMap((a) => units.filter((b) => b !== a).map((b) => a + b)) : [], out: Attack[] = [];
  for (const after of ends) {
    for (const again of units) for (const before of ['', ...(isThorough ? units : [])]) out.push({ before, again, after });
    for (const again of pairs) out.push({ before: '', again, after });
  }
  return out;
}

// Milliseconds of the processor: on the clock whatever takes long is interrupted by all else that runs, and seems to take longer still.
function timeOf(pattern: RegExp, text: string): number {
  const start = process.threadCpuUsage();
  pattern.lastIndex = 0;
  if (pattern.global) text.replace(pattern, ''); else pattern.test(text);
  return process.threadCpuUsage(start).user / 1000;
}

// How many milliseconds 3000 letters take, if that is more than in proportion to their number: 0 for most.
export function slowness(pattern: RegExp, { before, again, after }: Attack): number {
  const time = (size: number, times = 2): number => {
    const text = before + again.repeat(size) + after;
    let least = timeOf(pattern, text);
    for (let i = 1; i < times && least >= 3; i++) least = Math.min(least, timeOf(pattern, text));   // the machine may have had something else to do
    return least;
  };
  for (const size of [14, 22, 34, 70, 200, 1000, 3000]) {
    const taken = time(size);
    if (taken < 3) continue;
    // What gives up after some hundred letters looks the same until there are more of them.
    const more = size < 200 ? Infinity : time(4 * size);
    return more > 500 || time(16 * size, 5) > 9 * more ? taken * (3000 / size) ** 2 : 0;
  }
  return 0;
}

export interface Slow extends Pattern { readonly attack: Attack; readonly time: number }
export function slowPatterns(patterns: readonly Pattern[], isThorough: boolean): Slow[] {
  return patterns.flatMap((one) => {
    let worst: Slow | undefined;
    for (const attack of attacksOn(one.pattern, isThorough)) {
      const time = slowness(one.pattern, attack);
      if (time > (worst?.time ?? 0)) worst = { ...one, attack, time };
      if (time > 5000) break;
    }
    return worst ?? [];
  });
}
