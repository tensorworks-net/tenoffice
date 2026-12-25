// What two presentations say differently, for the corpus scripts that write one and read it again.
import { OPTIONS } from '../src/core/chart/edit/parts.ts';
import { withoutHidden } from '../src/core/chart/filter.ts';
import type { Chart, Plot, PlotType } from '../src/core/chart/model.ts';
import { isControl } from '../src/core/drawing/ooxml/controls.ts';
import { standsOnAxes } from '../src/core/chart/chartml/plots.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { entryOf } from '../src/core/entries.ts';

const isLinked = (chart: unknown): chart is Chart => (chart as Chart).workbook?.url !== undefined && !!(chart as Chart).hiddenCategories?.length;
const isPlainBox = (geometry: unknown): boolean => ['{}', '{"preset":"rect"}'].includes(JSON.stringify(geometry ?? {})); // what is said of none
const hasOption = (type: PlotType, key: string): boolean => (key === 'axes' ? standsOnAxes({ type } as Plot) : entryOf(OPTIONS, key)?.includes(type) ?? true);

// Where two presentations differ, but for what a file cannot keep apart: parts of the unit it measures in, nothing said
// and nothing in it, the names of parts, and what is kept of a file that was not there before it was written. Shapes, plots
// and axes may be called something else, if they are so wherever they are meant.
const isEmpty = (blocks: unknown): boolean => !Array.isArray(blocks) || JSON.stringify(blocks).replace('{"type":"paragraph","props":{},"content":[]}', '') === '[]';
const controlsLast = (drawings: readonly Drawing[]): Drawing[] => [...drawings.filter((one) => !isControl(one)), ...drawings.filter(isControl)];
const NAMES = /\/(?:id|shape|plot|axes|shapes|start|end)(?:\/\d+|\/shape)?$/, PLAIN_TABLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';
// A file has controls in front of all shapes, wherever they stood between them.
export function* differences(a: unknown, b: unknown, path = '', names = new Map<unknown, unknown>()): Generator<string> {
  if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1 / 12700) return;
  if (Object.is(a, b) || /\/(?:extra|parts|theme|media|name|image|drawn|looks)$/.test(path) || (path.endsWith('/table/style') && (a ?? PLAIN_TABLE) === (b ?? PLAIN_TABLE))) return;
  if (typeof a === 'string' && typeof b === 'string' && NAMES.test(path)) {
    if (!names.has(a)) names.set(a, b);
    if (names.get(a) === b) return;
  }
  // How a branch of an organization chart hangs is not in the file once it is laid out as something else.
  if (/\/points\/\d+\/branch$/.test(path) && b === undefined) return;
  // Where the data of a chart are in its own workbook is said when that is written; what they are is compared.
  if (/\/chart\/(?:workbook$|series\/\d+\/\w+\/formula$)/.test(path) || (/\/labels\/show\w+$/.test(path) && !a === !b)) return;
  // A file has nothing of hidden categories but in the workbook of the chart, and that is not in this one.
  if (path.endsWith('/chart') && isLinked(a) && isLinked(b)) {
    if (JSON.stringify(a.hiddenCategories) !== JSON.stringify(b.hiddenCategories)) yield `${path}/hiddenCategories: ${JSON.stringify(a.hiddenCategories)} → ${JSON.stringify(b.hiddenCategories)}`;
    yield* differences(withoutHidden(a), withoutHidden(b), path, names);
    return;
  }
  if (path.endsWith('/geometry') && isPlainBox(a) && isPlainBox(b)) return;
  if (path.endsWith('/text/blocks') && isEmpty(a) && isEmpty(b)) return;
  const [one, two] = [a ?? {}, b ?? {}];
  if (typeof one !== 'object' || typeof two !== 'object') { yield `${path}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`; return; }
  if (Array.isArray(one) && Array.isArray(two) && /^\/slides\/\d+\/shapes$/.test(path) && one.length === two.length && (one as readonly Drawing[]).some(isControl)) {
    yield* differences(controlsLast(one), controlsLast(two), `${path}!`, names);
    return;
  }
  for (const key of new Set([...Object.keys(one), ...Object.keys(two)])) {
    if (/\/plots\/\d+$/.test(path) && !hasOption((one as Plot).type, key)) continue; // it is left from what the chart was before
    if (key === 'shapes' && 'content' in one) continue; // the pictures of diagrams are made anew
    // What a slide or a chart calls its parts is its own business.
    yield* differences((one as Record<string, unknown>)[key], (two as Record<string, unknown>)[key], `${path}/${key}`, key === 'chart' || /^\/slides$/.test(path) ? new Map() : names);
  }
}

// The same for things of the same kind, for counting them.
export const general = (message: string): string => message.replace(/\{[^}]*\}|\d+(?:\.\d+)?/g, '#').slice(0, 160);
