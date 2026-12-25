// Every equation in the corpus' packages: read and written without loss, laid out, and as text and back.
//
//   ./dev node test/math.corpus.ts [part of a path] [--every <n>] [--examples <n>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fromLatex } from '../src/core/math/latex/read.ts';
import { toLatex } from '../src/core/math/latex/write.ts';
import { fromLinear } from '../src/core/math/linear/read.ts';
import { toLinear } from '../src/core/math/linear/write.ts';
import { layoutEquation } from '../src/core/math/layout.ts';
import { readEquation, writeEquation } from '../src/core/math/omml.ts';
import { Package } from '../src/core/package/opc.ts';
import { elements, parseXml, serialize, textContent, type XmlElement } from '../src/core/package/xml.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';

const { values: { every, examples }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string', default: '1' }, examples: { type: 'string', default: '3' } },
});
const PACKAGES = /^(doc|dot|ppt|pot|pps)[xm]$|^flat-/;
const documents = (await corpus()).filter(({ format, path }) => PACKAGES.test(format) && path.includes(wanted)).filter((_, index) => index % Number(every) === 0);

const style = { font: { latin: 'Cambria Math' }, size: 11, fill: { type: 'solid', color: [0, 0, 0, 1] } } as const;
const failures = new Map<string, { count: number; readonly examples: string[] }>();
let files = 0, count = 0, time = 0, slowest = 0, slow = '';
process.on('SIGTERM', () => { report(); process.exit(1); });

function fail(kind: string, example: string): void {
  const failure = failures.get(kind) ?? { count: 0, examples: [] };
  failure.count++;
  if (failure.examples.length < Number(examples)) failure.examples.push(example);
  failures.set(kind, failure);
}

// What an equation is made of, but for how its text is cut into runs.
function inventory(element: XmlElement): string[] {
  const found: string[] = [];
  const visit = ({ name, attributes, children }: XmlElement, inRun: boolean): void => {
    if (/^m:.*Pr$/.test(name) && name !== 'm:ctrlPr' && !children.length) return;
    const isRun = inRun || name === 'm:r' || name === 'w:r';
    if (!/^(m:r|m:rPr|w:r|m:t|w:t)$/.test(name)) found.push(`${isRun ? 'run ' : ''}<${name} ${JSON.stringify(Object.entries(attributes).filter(([key, value]) => !/^w:rsid|^xml/.test(key) && !(key === 'm:val' && /^(1|on|true)$/.test(value))))}`);
    for (const child of children) if (typeof child === 'object' && 'name' in child) visit(child, isRun);
  };
  visit(element, false);
  return [...new Set(found.filter((each) => each.startsWith('run ')).sort()), ...found.filter((each) => !each.startsWith('run ')).sort()];
}

const textOf = (element: XmlElement): string => (/^(m|w|a):(t|delText)$/.test(element.name) ? textContent(element) : Array.from(elements(element), textOf).join(''));

function check(source: XmlElement, path: string): void {
  const attempt = <T>(kind: string, work: () => T): T | undefined => {
    try {
      return work();
    } catch (error) {
      fail(`${kind} throws: ${String((error as Error).stack?.split('\n').slice(0, 3).join(' '))}`, path);
      return undefined;
    }
  };
  const equation = attempt('reading', () => readEquation(source));
  if (!equation) return;
  const written = attempt('writing', () => writeEquation(equation));
  if (written) {
    if (textOf(written) !== textOf(source)) fail('text is lost', `${path}\n      ${textOf(source).slice(0, 100)}\n      ${textOf(written).slice(0, 100)}`);
    const [before, after] = [inventory(source), inventory(written)], lost = before.filter((each) => !after.includes(each)), more = after.filter((each) => !before.includes(each));
    if (lost.length || more.length || before.length !== after.length) fail('elements are lost or added', `${path} lost ${lost.slice(0, 4).join(' ')} added ${more.slice(0, 4).join(' ')} ${before.length} ${after.length}`);
    if (serialize(writeEquation(readEquation(written))) !== serialize(written)) fail('written again it is different', path);
  }
  const start = performance.now(), laid = attempt('layout', () => layoutEquation(equation, { fonts, style, display: source.name === 'm:oMathPara', width: 450 }));
  const took = performance.now() - start;
  time += took;
  if (took > slowest) [slowest, slow] = [took, path];
  if (laid && ![laid.width, laid.ascent, laid.descent].every(Number.isFinite)) fail('layout has no size', path);

  for (const exact of [false, true]) {
    const text = attempt('UnicodeMath', () => toLinear(equation, { exact }));
    if (text === undefined) continue;
    const back = attempt('reading UnicodeMath', () => toLinear({ lines: [fromLinear(text, { exact })] }, { exact }));
    const third = back === undefined ? undefined : attempt('reading it again', () => toLinear({ lines: [fromLinear(back, { exact })] }, { exact }));
    if (third !== back) fail(`UnicodeMath${exact ? ', exact,' : ''} changes each time it is read`, `${path}\n      ${back?.slice(0, 200)}\n      ${third?.slice(0, 200)}`);
    if (back !== undefined && back !== text) fail(`UnicodeMath${exact ? ', exact,' : ''} is read otherwise`, `${path}\n      ${text.slice(0, 200)}\n      ${back.slice(0, 200)}`);
  }
  const latex = attempt('LaTeX', () => toLatex(equation)), read = latex === undefined ? undefined : attempt('reading LaTeX', () => fromLatex(latex));
  if (read) {
    const [a, b] = [equation, read].map((each) => toLinear(each).replace(/[\s\u2061〖〗┤├()"]/g, ''));
    if (a !== b) fail('LaTeX is read otherwise', `${path}\n      ${latex!.slice(0, 250)}\n      ${toLinear(equation).slice(0, 250)}\n      ${toLinear(read).slice(0, 250)}`);
  }
}

for (const { path } of documents) {
  let pkg: Package;
  try {
    pkg = Package.read(readFileSync(join(LAB, 'corpus', path)));
  } catch {
    continue;                              // not the matter here
  }
  const before = count;
  for (const name of pkg.names) {
    if (!/^\/(word|ppt)\/.*\.xml$/.test(name)) continue;
    try {
      const text = new TextDecoder().decode(pkg.data(name)!);
      if (!text.includes('oMath')) continue;
      const visit = (element: XmlElement): void => {
        if (element.name === 'm:oMathPara' || element.name === 'm:oMath') {
          count++;
          check(element, path);
        } else {
          for (const inner of elements(element)) visit(inner);
        }
      };
      visit(parseXml(text));
    } catch { /* a damaged part */ }
  }
  if (count > before) files++;
}
report();

function report(): void {
  console.log(`${count} equations in ${files} of ${documents.length} files; layout ${(time / Math.max(1, count)).toFixed(2)} ms each, the slowest ${slowest.toFixed(0)} ms (${slow})`);
  for (const [kind, { count: times, examples: some }] of [...failures].sort((a, b) => b[1].count - a[1].count)) console.log(`${times} ${kind}${some.map((each) => `\n    ${each}`).join('')}`);
}
