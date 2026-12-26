// Which records may follow each other, as the specifications write it down (ABNF, RFC 5234):
//
//   SHEET = BOF *(Row / Cell) [Note] 1*2Window EOF
//
// Names in capitals are rules, all others are records. A sequence is tried against a rule from one record to the next.

export interface Mistake {
  readonly at: number;
  readonly missing: readonly string[];     // what would have to stand before the record; none if it may not come after those before it at all
}
export interface Grammar {
  // Goes on behind a mistake as if the missing records were there, or that in the wrong place were not.
  mistakes(rule: string, records: readonly string[]): readonly Mistake[];
}

type Rule = string | { readonly all: readonly Rule[] } | { readonly any: readonly Rule[] } | { readonly of: Rule; readonly least: number; readonly most: number };

const END = 'the end';
const MANY = 40;                                                 // so many are as good as any number

export function grammarOf(text: string): Grammar {
  const rules = new Map<string, Rule>(), starts = new Map<string, State>();
  for (const [, name, body] of text.matchAll(/^(\w+) =((?:.*(?:\n[ \t]+.*)*))/gm)) rules.set(name!, parse(body!));
  // From what comes after to what comes first, so that each state knows its next.
  const build = (rule: Rule, next: State): State => {
    if (typeof rule === 'string') {
      const own = rules.get(rule);
      return own === undefined ? { record: rule, next: [next] } : build(own, next);
    }
    if ('all' in rule) return rule.all.reduceRight((after, one) => build(one, after), next);
    if ('any' in rule) return { next: rule.any.map((one) => build(one, next)) };
    let state = next;
    if (rule.most > MANY) {
      const loop: { next: State[] } = { next: [next] };
      loop.next.unshift(build(rule.of, loop));
      state = loop;
    } else for (let i = rule.least; i < rule.most; i++) state = { next: [build(rule.of, state), next] };
    for (let i = 0; i < rule.least; i++) state = build(rule.of, state);
    return state;
  };
  return {
    mistakes(rule, records) {
      if (!starts.has(rule)) starts.set(rule, build(rule, { record: END, next: [] }));
      const found: Mistake[] = [];
      let states = reachable([starts.get(rule)!]);
      [...records, END].forEach((record, at) => {
        const { missing, matching } = search(states, record);
        if (!matching.length || missing.length) found.push({ at, missing });
        if (matching.length) states = reachable(matching.flatMap(({ next }) => next));
      });
      return found;
    },
  };
}

interface State { readonly record?: string; readonly next: readonly State[] }

function reachable(from: readonly State[]): State[] {
  const seen = new Set<State>(), all = [...from];
  for (let state = all.pop(); state; state = all.pop()) {
    if (seen.has(state)) continue;
    seen.add(state);
    if (state.record === undefined) all.push(...state.next);
  }
  return [...seen].filter(({ record }) => record !== undefined);
}

// The states for a record that come next, or as few records later as possible: `missing` are those.
function search(states: readonly State[], record: string): { missing: readonly string[]; matching: readonly State[] } {
  const seen = new Set<State>(states);
  let front = states.map((state) => ({ state, missing: [] as readonly string[] }));
  while (front.length) {
    const matching = front.filter(({ state }) => state.record === record), [first] = matching;
    if (first) return { missing: first.missing, matching: matching.map(({ state }) => state) };
    front = front.flatMap(({ state, missing }) => reachable(state.next).filter((next) => !seen.has(next) && seen.add(next)).map((next) => ({ state: next, missing: [...missing, state.record!] })));
  }
  return { missing: [], matching: [] };
}

function parse(text: string): Rule {
  const words = text.match(/\d*\*\d*|\d+|\w+|[()[\]/]/g) ?? [];
  let at = 0;
  const alternatives = (): Rule => {
    const any = [sequence()];
    while (words[at] === '/') { at++; any.push(sequence()); }
    return any.length > 1 ? { any } : any[0]!;
  };
  const sequence = (): Rule => {
    const all: Rule[] = [];
    while (at < words.length && !/^[)\]/]$/.test(words[at]!)) all.push(repeated());
    return { all };
  };
  const repeated = (): Rule => {
    const word = words[at]!, [, least, star, most] = /^(\d*)(\*?)(\d*)$/.exec(word) ?? [];
    if (star === undefined) return one();
    at++;
    const from = Number(least || 0);
    return { of: one(), least: from, most: star ? Number(most || Infinity) : from };
  };
  const one = (): Rule => {
    const word = words[at++]!;
    if (word !== '(' && word !== '[') return word;
    const inside = alternatives();
    at++;
    return word === '[' ? { of: inside, least: 0, most: 1 } : inside;
  };
  return alternatives();
}
