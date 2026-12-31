// Excel and Calc spell their additive forecasts alike in files, but fit different models.
// The distinct Calc names in the model let XLSX retain an editable Excel expression.
import type { Node } from './ast.ts';
import { tryParse } from './parse.ts';
import { print } from './print.ts';

const CALL = /\bFORECAST\.ETS(?:\.(?:ADD|STAT(?:\.ADD)?|CONFINT|PI\.ADD|SEASONALITY))?\s*\(/i;
const BASE = 'FORECAST.ETS';

export function forecastNames(source: string, calc: boolean): string {
  if (!CALL.test(source)) return source;
  const tree = tryParse(source);
  if (!tree) return source;
  let changed = false;
  function call(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || !node.name) return undefined;
    const name = node.name.toUpperCase();
    let replacement: string, args: readonly string[] | undefined;
    if (calc) {
      if (name === BASE || name === BASE + '.STAT') replacement = name + '.ADD';
      else if (name === BASE + '.CONFINT') replacement = BASE + '.PI.ADD';
      else if (name === BASE + '.SEASONALITY' && node.args.length >= 2 && node.args.length <= 4) {
        replacement = BASE + '.STAT.ADD';
        const parts = node.args.map((arg) => print(arg, call));
        args = [...parts.slice(0, 2), '9', '1', ...parts.slice(2)];
      } else return undefined;
    } else {
      if (name === BASE + '.ADD') replacement = BASE;
      else if (name === BASE + '.PI.ADD') replacement = BASE + '.CONFINT';
      else if (name === BASE + '.STAT.ADD') {
        const [, , kind, period] = node.args;
        if (kind?.type === 'number' && kind.value === 9 && period?.type === 'number' && period.value === 1) {
          replacement = BASE + '.SEASONALITY';
          args = [...node.args.slice(0, 2), ...node.args.slice(4)].map((arg) => print(arg, call));
        } else replacement = BASE + '.STAT';
      } else return undefined;
    }
    changed = true;
    return `${replacement}(${args ?? node.args.map((arg) => print(arg, call))})`;
  }
  const result = print(tree, call);
  return changed ? result : source;
}
