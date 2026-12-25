// The effects of slides/edit/effects beside those that real presentations have: `./dev node test/effects.corpus.ts [regular
// expression for "entr 2 4"] [--every N] [--show]`. An effect in a file is made anew, as long as it is there; what then
// differs is listed by effect, for the way of writing it that is nearest. What people choose (a color, an angle, a path) and
// what says nothing, such as `additive: 'base'`, does not count.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { read as readPresentation } from '../src/slides/index.ts';
import { makeEffect } from '../src/slides/edit/effect.ts';
import { effectOf } from '../src/slides/edit/effects/index.ts';
import { effectsIn, once, sequencesIn } from '../src/slides/edit/timing.ts';
import type { TimeNode, TimeValue } from '../src/slides/model.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every, show }, positionals: [wanted = '.'] } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, show: { type: 'boolean', default: false } } });
const PRESENTATIONS = /^(pptx|pptm|ppsx|ppsm|potx|potm|ppt|pps|pot)$/;
const documents = (await corpus()).filter(({ format }) => PRESENTATIONS.test(format)).filter((_, i) => i % Number(every) === 0);

const share = (seconds: number, whole: number): number => Math.round((seconds / whole) * 50) / 50;
const said = (value: TimeValue | undefined): string => (typeof value === 'object' ? JSON.stringify(value) : String(value ?? '').replace(/[()\s]/g, '').replace(/\b0(?=\.\d)|(?<=\.\d+)0+$/g, ''));

// What a part comes to, in shares of the whole time. A value to be chosen is left out.
function told(node: TimeNode, whole: number, isChosen: boolean): string {
  const { type, attribute = [], start, duration, keyframes, from, to, by, effect, path, command, colorSpace } = node, moment = typeof duration !== 'number' || duration <= 0.001;
  const values = keyframes?.map(({ at, value, formula }) => `${at}:${said(value)}${formula ? ` ${said(formula)}` : ''}`) ?? (type === 'animate' && from !== undefined ? [`0:${said(from)}`, `1:${said(to)}`] : isChosen ? [] : [from, to, by].map(said));
  const when = Number(start?.[0]?.delay ?? 0);
  return [type, attribute.join(), colorSpace === 'hsl' ? 'hsl' : '', values.join(' '), effect ?? '', path !== undefined ? 'path' : '', command?.text ?? '', `at ${share(when, whole)} for ${moment ? '-' : share(duration, whole)}`].filter(Boolean).join(' | ');
}

const found = new Map<string, { same: number; count: number; nearest?: readonly string[]; file: string }>();
let read = 0;
for (const { path } of documents) {
  let presentation;
  try { presentation = await readPresentation(new Uint8Array(readFileSync(join(LAB, 'corpus', path)))); } catch { continue; }
  read++;
  for (const { timing } of [...presentation.slides, ...Object.values(presentation.layouts), ...Object.values(presentation.masters)]) for (const sequence of sequencesIn(timing, [])) for (const { node } of effectsIn(sequence.node, [])) {
    const { preset, children = [] } = node, key = preset && `${preset.class} ${preset.id} ${preset.subtype ?? 0}`;
    if (!key || preset.class === 'verb' || !new RegExp(wanted).test(key)) continue;
    const entry = found.get(key) ?? { same: 0, count: 0, file: path }, known = effectOf(node);
    found.set(key, entry);
    entry.count++;
    if (!known) continue;
    const { effect, direction } = known, whole = once(node) || effect.duration, isChosen = effect.takes !== undefined;
    const { nodes } = makeEffect(effect, {}, { ...(direction && { direction }) }, presentation), ours = nodes.map((part) => told(part, effect.duration, isChosen)), theirs = children.map((part) => told(part, whole, isChosen));
    const differences = [...theirs.filter((one) => !ours.includes(one)).map((one) => `file  ${one}`), ...ours.filter((one) => !theirs.includes(one)).map((one) => `ours  ${one}`)];
    if (!differences.length) entry.same++;
    if (!entry.nearest || differences.length < entry.nearest.length) Object.assign(entry, { nearest: differences, file: path });
  }
}

const all = [...found].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })), sum = (of: (entry: (typeof all)[number][1]) => number): number => all.reduce((total, [, entry]) => total + of(entry), 0);
console.log({ files: documents.length, read, effects: sum(({ count }) => count), same: sum(({ same }) => same), kinds: all.length, 'kinds that never fit': all.filter(([, { same }]) => !same).length, 'kinds not known': all.filter(([, { nearest }]) => !nearest).length });
for (const [key, { same, count, nearest, file }] of all) {
  if (!show && same) continue;
  console.log(`${key}  ${same} of ${count}  ${nearest ? '' : 'not known  '}${file}`);
  if (nearest?.length) console.log(nearest.map((one) => `    ${one}`).join('\n'));
}
