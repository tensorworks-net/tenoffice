// Every formula of every sample: does it come to what Visio wrote beside it?
// ./dev light node tools/visio/cells.ts directory [number of groups to show] [part of file name] [--legacy]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read } from '../../src/visio/files.ts';
import { languageId } from '../../src/visio/languages.ts';
import { storedCurrency } from '../../src/visio/formula/currency.ts';
import { evaluate } from '../../src/visio/formula/evaluate.ts';
import { parseFormula, placeOf } from '../../src/visio/formula/parse.ts';
import { daysOf } from '../../src/visio/formula/dates.ts';
import { toNumber, unitNamed, type ResultUnit } from '../../src/visio/formula/units.ts';
import { coordinate, pageSheets, Place } from '../../src/visio/resolve/sheets.ts';
import { drawingColor } from '../../src/visio/resolve/colors.ts';
import { isEvent } from '../../src/visio/resolve/formulas.ts';
import { FormulaError, isCurrency, isCurve, isPoint, textOf, type Value } from '../../src/visio/formula/value.ts';
import type { Cell, VisioDocument } from '../../src/visio/model.ts';

const [root, limit, only] = process.argv.slice(2).filter((arg) => arg !== '--legacy'), show = Number(limit ?? 40);
if (!root) throw new Error('Supply a directory of Visio files');
const files = process.argv.includes('--legacy') ? /\.v(?:s[dst][xm]?|[dst]x)$/i : /\.vs[dst][xm]$/i;
const wrong = new Map<string, number>(), sample = new Map<string, string>(), notKnown = new Map<string, number>();
let opened = 0, right = 0, bad = 0, open = 0, events = 0, uncomparable = 0, time = 0;
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const COLOR = /^(?:LineColor|FillForegnd|FillBkgnd|ShdwForegnd|ShdwBkgnd|Color|GlowColor|GradientStopColor|BevelContourColor|ExtrusionColor)$/;

// Do not count a converted font index, an unrecorded point or an empty geometry placeholder as a match.
function matches(drawing: VisioDocument, cell: string, unit: string | undefined, made: Value, was: string | number, scope: Place): boolean | undefined {
  if (/Font$/.test(cell) && typeof made === 'number' && typeof was === 'string' && !Number.isFinite(Number(was))) return undefined;
  if ((cell === 'LangID' || cell === 'DocLangID') && typeof made === 'number' && typeof was === 'string') was = languageId(was) ?? was;
  if (unit === 'COLOR' || COLOR.test(cell) || cell === 'TextBkgnd') {
    const color = (index: number): string | number => {
      // Zero is transparent for a text background. Its first palette entry is one.
      const n = index - (cell === 'TextBkgnd' ? 1 : 0);
      return Number.isInteger(n) && n >= 0 && (n < 24 || Object.hasOwn(drawing.colors ?? {}, n)) ? drawingColor(drawing, n) : index;
    };
    if (typeof made === 'number' && typeof was === 'string' && was.startsWith('#')) made = color(made);
    if (typeof was === 'number' && typeof made === 'string' && made.startsWith('#')) was = color(was);
  }
  if (isCurrency(made)) {
    const saved = storedCurrency(was);
    return !!saved && made.amount === saved.amount && made.currency === saved.currency;
  }
  if (isPoint(made) || isCurve(made)) {
    if (typeof was !== 'string' || !/^(?:PNT|POLYLINE|NURBS)\([\s\d.,+Ee-]+\)$/i.test(was)) return undefined;
    let saved: Value;
    try {
      saved = evaluate(parseFormula(was), scope);
    } catch (error) {
      if (error instanceof FormulaError) return undefined;
      throw error;
    }
    return isPoint(made) ? isPoint(saved) && near(made.x, saved.x) && near(made.y, saved.y)
      : isCurve(saved) && made.curve === saved.curve && made.numbers.length === saved.numbers.length && made.numbers.every((n, i) => near(n, saved.numbers[i]!));
  }
  if (typeof made === 'number') {
    if (typeof was === 'number') return near(made, was);
    if (!was.trim()) return false;
    const number = toNumber(was);
    return number !== undefined && near(made, number);
  }
  if (typeof made === 'boolean') return Number(made) === Number(was) || String(made).toUpperCase() === String(was).toUpperCase();
  if (typeof was === 'number' && unit && unitNamed(unit)) {
    const used: ResultUnit = {}, number = toNumber(made, used);
    return number !== undefined && (!used.name || used.name === unit) && near(number, was);
  }
  return made === String(was) || typeof was === 'number' && !!made.trim() && near(Number(made), was)
    || /^#[0-9A-F]{6}$/i.test(made) && made.toUpperCase() === String(was).toUpperCase();
}

for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((one) => files.test(one) && !one.includes('clusterfuzz') && (!only || one.includes(only))).sort()) {
  const drawing = await read(readFileSync(join(root, name)));
  opened++;
  const start = performance.now();
  for (const contents of [...drawing.pages, ...drawing.masters]) {
    const sheets = pageSheets(drawing, contents, true);
    for (const view of [sheets.sheet, ...sheets.all()]) {
      const each = (cell: string, given: Cell, section?: string, row?: string) => {
        if (given.formula === undefined || given.value === undefined || given.value === 'Themed') return;
        const place = placeOf(cell, section, row), found = view.find(place);
        if (!found?.formula || found.formula === 'No Formula') return;
        if (isEvent(cell, section)) { events++; return; }
        const where = `${name} ${contents.name} ${view.id}!${place.key}`, scope = new Place(view, place, found.level);
        let made: Value;
        try { made = coordinate(evaluate(parseFormula(found.formula), scope), place); } catch (error) {
          if (!(error instanceof FormulaError)) throw error;
          const { code } = error;
          if (code === undefined) {
            open++;
            const calls = [...found.formula.matchAll(/([A-Za-z_]\w*)\(/g)].map((m) => m[1]!.toUpperCase())
              .filter((one) => !['IF', 'GUARD', 'AND', 'OR', 'NOT'].includes(one)).join(' ').slice(0, 60);
            notKnown.set(calls, (notKnown.get(calls) ?? 0) + 1);
            return;
          }
          if (given.error === code) { right++; return; }
          made = code;
        }
        const was = given.unit === 'DATE' ? daysOf(String(given.value)) ?? given.value : given.value;
        const ok = !given.error && matches(drawing, cell, given.unit, made, was, scope);
        if (ok === undefined) { uncomparable++; return; }
        if (ok) { right++; return; }
        bad++;
        const kind = `${cell} = ${found.formula.replace(/\d+(\.\d+)?/g, '#').slice(0, 90)}`;
        wrong.set(kind, (wrong.get(kind) ?? 0) + 1);
        if (!sample.has(kind)) sample.set(kind, `${where} level ${found.level} F=${found.formula.slice(0, 110)} is ${JSON.stringify(textOf(made)).slice(0, 60)}, was ${JSON.stringify(given.error ?? was).slice(0, 60)}`);
      };
      for (const [cell, given] of Object.entries(view.sheet.cells)) each(cell, given);
      for (const [section, { rows, cells = {} }] of Object.entries(view.sheet.sections)) {
        for (const [cell, given] of Object.entries(cells)) each(cell, given, section);
        for (const [row, { cells: inner }] of Object.entries(rows)) for (const [cell, given] of Object.entries(inner)) each(cell, given, section, row);
      }
    }
  }
  time += performance.now() - start;
}
console.log({ opened, right, bad, open, uncomparable, events, ms: Math.round(time) });
console.log('not known:', [...notKnown].sort((a, b) => b[1] - a[1]).slice(0, 25));
for (const [kind, count] of [...wrong].sort((a, b) => b[1] - a[1]).slice(0, show)) console.log(count, kind, '\n     ', sample.get(kind));
