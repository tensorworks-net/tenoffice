// THEME predates THEMEVAL. A fixed color scheme and a fixed effects scheme
// can be chosen independently, including by a reference to a custom master.
import { entryOf } from '../../core/entries.ts';
import { colorOf, fromParts, toParts } from '../formula/colors.ts';
import { parseFormula, placeOf, type CellPlace } from '../formula/parse.ts';
import { errorOf, unknown, type Value } from '../formula/value.ts';
import type { Master } from '../model.ts';
import { COLORS, EFFECTS, FACES, PALETTES, SCRIPTS } from './fixed-schemes.ts';
import type { Place, SheetView } from './sheets.ts';
import { isThemed } from './theme.ts';

const COLOR = placeOf('Value', 'User', 'msvThemeColors'), EFFECT = placeOf('Value', 'User', 'msvThemeEffects');
const properties = new Map([...COLORS, ...Object.keys(EFFECTS), 'AsianFont', 'ComplexFont'].map((key) => [key.toLowerCase(), key]));
const scripts = new Map<string, string>();
function scriptOf(language: string): string {
  const found = scripts.get(language);
  if (found !== undefined) return found;
  let script = '';
  try {
    const locale = new Intl.Locale(language.replaceAll('_', '-')).maximize();
    const tag = locale.script?.toUpperCase() ?? '';
    script = locale.language === 'vi' ? 'VIET' : locale.language === 'ug' ? 'UIGH' : tag === 'KORE' ? 'HANG' : tag;
  } catch { /* no script for an unknown language */ }
  if (scripts.size >= 256) scripts.clear();
  scripts.set(language, script);
  return script;
}

function face(index: number, asian: boolean, language?: string): string | number {
  if (!language) return 0;
  const script = scriptOf(language);
  if (asian !== ['HANS', 'HANT', 'JPAN', 'HANG'].includes(script)) return 0;
  const font = entryOf(SCRIPTS, script)?.[index - 1];
  return font === undefined ? 0 : FACES[font] ?? 0;
}

// MS-VSDX 2.2.7.5.1. The property rows are on the root shape of the master.
const schemes = new WeakMap<readonly Master[], ReadonlyMap<string, Master>>();
function custom(place: Place, formula: string, property: string): Value {
  let node = parseFormula(formula);
  while (node.kind === 'call' && node.name === 'GUARD' && node.arguments[0]) node = node.arguments[0];
  const id = node.kind === 'call' && node.name === 'USE' ? node.arguments[0] : undefined;
  if (id?.kind !== 'value' || typeof id.value !== 'string') throw unknown();
  const { masters } = place.view.page.common.drawing;
  let byId = schemes.get(masters);
  if (!byId) {
    const all = new Map<string, Master>();
    for (const master of masters) if (master.uniqueId) all.set(master.uniqueId.toLowerCase(), master);
    schemes.set(masters, byId = all);
  }
  const master = byId.get(id.value.toLowerCase());
  if (!master) throw unknown();
  const value = place.masterRoot(master).value(placeOf('Value', 'User', 'msvTheme' + property));
  if (value === undefined) throw unknown();
  return value;
}

function source(view: SheetView, scheme: CellPlace): SheetView | undefined {
  if (view.find(scheme)) return view;
  const page = view.uses(view.page.sheet, scheme);
  return page.find(scheme) && page;
}

export function fixedTheme(place: Place, name: string): Value | undefined {
  const property = properties.get(name.toLowerCase());
  if (!property) {
    // Color By Value in the older data graphics passes a hue at the midpoint
    // of both HSL scales. Visio expands it to full saturation on the lower
    // side of the midpoint (119 out of 240). Keep other RGB results as saved.
    if (/^#[\da-f]{6}$/i.test(name)) {
      const [h, s, l] = toParts(colorOf(name, place));
      if (s === 120 && l === 120) return fromParts([h, 240, 119]);
      throw unknown();
    }
    throw errorOf('#VALUE!');
  }
  const color = COLORS.indexOf(property), scheme = color >= 0 ? COLOR : EFFECT;
  const view = source(place.view, scheme);
  if (!view) {
    // A scheme master's sample draws itself with its own property rows.
    // Other unthemed shapes can omit the index for the original scheme.
    const own = place.view.value(placeOf('Value', 'User', 'msvTheme' + property));
    if (own !== undefined) return own;
    if (isThemed(place.view)) return undefined;
  }
  const index = view?.number(scheme, -1) ?? 0;
  if (index === 254 && view) return custom(place, view.find(scheme)?.formula ?? '', property);
  if (!Number.isInteger(index) || index < 0) throw errorOf('#VALUE!');
  if (color >= 0) {
    const palette = PALETTES[index];
    if (!palette) throw unknown();
    return '#' + palette.slice(color * 7, color * 7 + 6);
  }
  if (property === 'AsianFont' || property === 'ComplexFont') return face(index, property === 'AsianFont', place.view.page.common.drawing.properties.language);
  const value = entryOf(EFFECTS, property)?.[index];
  if (value === undefined) throw unknown();
  return value;
}
