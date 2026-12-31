// MS-VSDX 2.2.7.8 and VisMasterProperties. A master used as a fill, line or line end is
// referenced by USE in a cell, independently of the master of the shape itself.
import { parseFormula } from '../formula/parse.ts';
import type { Master } from '../model.ts';

export const PATTERN_CELLS = ['FillPattern', 'LinePattern', 'BeginArrow', 'EndArrow'] as const;
export type PatternCell = typeof PATTERN_CELLS[number];
export const CUSTOM = 254;

const names = new WeakMap<readonly Master[], ReadonlyMap<string, Master>>();
export function patternIn(masters: readonly Master[], cell: PatternCell, formula: string): Master | undefined {
  let call = parseFormula(formula);
  while (call.kind === 'call' && (call.name === 'GUARD' || call.name === 'THEMEGUARD') && call.arguments[0]) call = call.arguments[0];
  const subject = call.kind === 'call' && call.name === 'USE' ? call.arguments[0] : undefined;
  const name = subject?.kind === 'value' ? subject.value : /^=?USE\((\{[a-f\d-]{36}\})\)$/i.exec(formula)?.[1];
  if (typeof name !== 'string' || !name) return undefined;
  let byName = names.get(masters);
  if (!byName) {
    const known = new Map<string, Master>();
    for (const master of masters) {
      // The universal name takes precedence over any translations. Old drawings can
      // also contain the local name or a GUID.
      for (const key of [master.name, master.universalName, master.uniqueId, master.baseId]) if (key) {
        const lower = key.toLowerCase();
        if (!known.has(lower) || key === master.universalName) known.set(lower, master);
      }
    }
    names.set(masters, byName = known);
  }
  const master = byName.get(name.toLowerCase()), kind = cell === 'FillPattern' ? 4 : cell === 'LinePattern' ? 1 : 2;
  return (Number(master?.attributes?.['PatternFlags']) & 7) === kind ? master : undefined;
}
