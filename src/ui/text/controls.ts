// What is done to letters and paragraphs in all three applications, as controls. Each application says what is in force where somebody
// is, and how it changes it (`TextUi`).
import type { Color } from '../../core/color.ts';
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { Formatting } from '../../core/text/edit/format.ts';
import type { Alignment, CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { Palette } from '../kit/colors.ts';
import type { Control, Look, Option } from '../kit/control.ts';
import * as icons from '../kit/icons/text.ts';

export type Toggled = 'bold' | 'italic' | 'underline' | 'strike' | 'doubleStrike' | 'superscript' | 'subscript' | 'smallCaps' | 'allCaps' | 'hidden';

export interface TextUi {
  readonly takesText: boolean;             // there is text where somebody is: not while a picture is selected
  readonly formatting: Formatting;
  readonly palette: Palette;
  readonly view: { readonly web: WebFonts };
  readonly fontOptions: (drawn?: DrawnNames) => readonly Option[];
  fontName(font: string): string;          // `+mn-lt` is a font of the theme
  isOn(what: Toggled): boolean;
  toggle(what: Toggled): unknown;
  format(change: Patch<CharacterProps>): unknown;
  formatParagraphs(change: Patch<ParagraphProps>): unknown;
  resize(direction: -1 | 1): unknown;
}

const off = ({ takesText }: TextUi): Look => (takesText ? {} : { off: true });
const toggle = (id: Toggled, label: string, icon: string, more: Partial<Control<TextUi>> = {}): Control<TextUi> =>
  ({ id, label, icon, group: 'Text', look: (ui: TextUi) => ({ ...off(ui), on: ui.takesText && ui.isOn(id) }), run: (ui: TextUi) => ui.toggle(id), ...more }) as Control<TextUi>;

export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 54, 60, 72, 96];

const cssOf = (ui: TextUi, color: Color | undefined): { value?: string } => (color && !('auto' in color) ? { value: ui.palette.css(color) } : {});

export const TEXT_CONTROLS: readonly Control<TextUi>[] = [
  {
    id: 'font', label: 'Font', kind: 'select', width: 150, listWidth: 240, group: 'Text', words: 'family typeface',
    look: (ui) => ({ ...off(ui), value: ui.formatting.character.mixed.includes('font') ? '' : ui.fontName(ui.formatting.character.props.font?.latin ?? '') }),
    ready: ({ view: { web } }) => web.names?.(),
    options: async (ui) => ui.fontOptions(await soon(ui.view.web.names?.())),
    pick: (ui, latin) => ui.format({ font: fontOf(latin) }),
    type: (ui, latin) => ui.format({ font: fontOf(latin) }),
  },
  {
    id: 'size', label: 'Font size', kind: 'select', width: 62, listWidth: 84, group: 'Text', exact: true,
    look: (ui) => ({ ...off(ui), value: ui.formatting.character.mixed.includes('size') ? '' : `${Math.round((ui.formatting.character.props.size ?? 0) * 10) / 10 || ''}` }),
    options: () => SIZES.map((size) => ({ value: `${size}` })),
    pick: (ui, size) => ui.format({ size: Number(size) }),
    type(ui, text) {
      const size = Math.round(Number.parseFloat(text.replace(',', '.')) * 2) / 2;
      if (size >= 1 && size <= 1638) ui.format({ size });
    },
  },
  toggle('bold', 'Bold', icons.bold, { keys: 'Mod+B', typed: true }),
  toggle('italic', 'Italic', icons.italic, { keys: 'Mod+I', typed: true }),
  toggle('underline', 'Underline', icons.underline, { keys: 'Mod+U', typed: true }),
  toggle('strike', 'Strikethrough', icons.strike, { keys: 'Mod+Shift+X' }),
  toggle('superscript', 'Superscript', icons.superscript, { keys: 'Mod+.' }),
  toggle('subscript', 'Subscript', icons.subscript, { keys: 'Mod+,' }),
  toggle('smallCaps', 'Small capitals', icons.capitals),
  toggle('allCaps', 'All capitals', icons.capitals),
  { id: 'larger', label: 'Larger text', icon: icons.larger, group: 'Text', keys: 'Mod+Shift+>', look: off, run: (ui) => ui.resize(1) },
  { id: 'smaller', label: 'Smaller text', icon: icons.smaller, group: 'Text', keys: 'Mod+Shift+<', look: off, run: (ui) => ui.resize(-1) },
  {
    id: 'color', label: 'Text color', icon: icons.letter, kind: 'color', group: 'Text', none: 'Automatic', first: { rgb: 'C00000' }, words: 'font',
    look: (ui) => ({ ...off(ui), ...cssOf(ui, ui.formatting.character.props.color) }), palette: ({ palette }) => palette, pick: (ui, color) => ui.format({ color: color ?? null, fill: null }),
  },
];

// A list opens at once, whatever has not come: then its names are in the letters that there are.
const soon = <T>(what: Promise<T> | undefined): Promise<T | undefined> => Promise.race([what, new Promise<undefined>((done) => { setTimeout(done, 200); })]);

const fontOf = (latin: string): NonNullable<CharacterProps['font']> => (latin.startsWith('+') ? { latin, eastAsian: latin.replace('-lt', '-ea'), complex: latin.replace('-lt', '-cs') } : { latin, eastAsian: latin, complex: latin });

const ALIGNED: readonly (readonly [Alignment, string, string, string])[] = [
  ['start', 'Align left', icons.alignLeft, 'Mod+Shift+L'], ['center', 'Center', icons.alignCenter, 'Mod+Shift+E'], ['end', 'Align right', icons.alignRight, 'Mod+Shift+R'], ['justify', 'Justify', icons.alignJustify, 'Mod+Shift+J'],
];
const SAME: Readonly<Partial<Record<Alignment, Alignment>>> = { left: 'start', right: 'end' };
const alignmentOf = ({ formatting: { paragraph: { props: { align = 'start' }, mixed } } }: TextUi): Alignment | undefined => (mixed.includes('align') ? undefined : SAME[align] ?? align);

export const PARAGRAPH_CONTROLS: readonly Control<TextUi>[] = [
  {
    id: 'align', label: 'Alignment', icon: icons.alignLeft, kind: 'menu', group: 'Paragraph', entries: () => ALIGNED.map(([to]) => `align-${to}`),
    look: (ui) => ({ ...off(ui), icon: ALIGNED.find(([to]) => to === alignmentOf(ui))?.[2] ?? icons.alignLeft }),
  },
  ...ALIGNED.map(([to, label, icon, keys]): Control<TextUi> => ({ id: `align-${to}`, label, icon, keys, group: 'Paragraph', one: true, look: (ui) => ({ ...off(ui), on: ui.takesText && alignmentOf(ui) === to }), run: (ui) => ui.formatParagraphs({ align: to }) })),
];

export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];
export const lineSpacingOf = ({ formatting: { paragraph: { props: { lineSpacing }, mixed } } }: TextUi): number | undefined =>
  (mixed.includes('lineSpacing') ? undefined : lineSpacing === undefined ? 1 : 'multiple' in lineSpacing ? Math.round(lineSpacing.multiple * 100) / 100 : undefined);
