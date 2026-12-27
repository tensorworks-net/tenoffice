// All that can be said of letters.
import type { CharacterProps, UnderlineStyle } from '../../../core/text/properties.ts';
import { ask } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

const LINES: readonly (readonly [UnderlineStyle, string])[] = [['none', 'None'], ['single', 'Single'], ['words', 'Words only'], ['double', 'Double'], ['thick', 'Thick'], ['dotted', 'Dots'], ['dash', 'Dashes'], ['dotDash', 'Dot and dash'], ['wave', 'Wave']];

export async function fontDialog(ui: WordUi): Promise<void> {
  const { props } = ui.formatting.character, { palette } = ui, now = ui.fontName(props.font?.latin ?? ''), names = [...new Set([now, ...ui.fontOptions().map(({ value }) => value).filter((name) => !name.startsWith('+'))])];
  const before = {
    font: now, size: props.size, color: props.color && !('auto' in props.color) ? props.color : null, underline: props.underline ?? 'none', strike: props.strike ?? 'none', caps: props.caps ?? 'none', script: props.script ?? 'normal',
    spacing: props.spacing ?? 0, scale: Math.round((props.scale ?? 1) * 100), raise: props.raise ?? 0, hidden: props.hidden ?? false,
  };
  const given = await ask(ui.kit, 'Font', {
    fields: {
      font: { kind: 'choice', label: 'Font', value: before.font, options: names.map((name) => [name, name || 'Several']), half: true }, size: { kind: 'number', label: 'Size', unit: 'pt', value: before.size, min: 1, max: 1638, step: 1, half: true, optional: true },
      color: { kind: 'color', label: 'Color', value: before.color, palette, none: 'Automatic', half: true }, underline: { kind: 'choice', label: 'Underline', value: before.underline, options: LINES, half: true },
      strike: { kind: 'choice', label: 'Strikethrough', value: before.strike, options: [['none', 'None'], ['single', 'Single'], ['double', 'Double']], half: true }, caps: { kind: 'choice', label: 'Capitals', value: before.caps, options: [['none', 'As typed'], ['small', 'Small capitals'], ['all', 'All capitals']], half: true },
      script: { kind: 'choice', label: 'Position', value: before.script, options: [['normal', 'Normal'], ['super', 'Superscript'], ['sub', 'Subscript']], half: true }, raise: { kind: 'number', label: 'Raised by', unit: 'pt', value: before.raise, half: true },
      spacing: { kind: 'number', label: 'Space between letters', unit: 'pt', value: before.spacing, step: 0.1, half: true }, scale: { kind: 'number', label: 'Width', unit: '%', value: before.scale, min: 1, max: 600, half: true }, hidden: { kind: 'check', label: 'Hidden', value: before.hidden },
    },
  });
  if (!given) return;
  // Only what was changed, so that what is mixed stays so.
  const { font, scale, ...others } = given, changed = Object.fromEntries(Object.entries(others).filter(([name, value]) => value !== before[name as keyof typeof before]));
  ui.format({ ...changed as CharacterProps, ...(font !== before.font && { font: { latin: font, eastAsian: font, complex: font } }), ...(scale !== before.scale && scale !== undefined && { scale: scale / 100 }) });
}
