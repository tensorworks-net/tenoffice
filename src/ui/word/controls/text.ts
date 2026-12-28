// Letters, paragraphs, styles and lists of a Word document. What the three applications have in common is in ui/text.
import { entryOf } from '../../../core/entries.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import type { LetterCase } from '../../../core/text/edit/case.ts';
import { changeCase, clearFormatting, formatParagraphs, indentParagraphs } from '../../../word/edit/format.ts';
import { continueList, indentList, listIn, outlineLevels, restartList, toggleList } from '../../../word/edit/lists.ts';
import { applyStyle, stylesOf } from '../../../word/edit/styles.ts';
import type { Style, WordDocument } from '../../../word/model.ts';
import type { Control, Look, Option } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/text.ts';
import { LINE_SPACINGS, lineSpacingOf, PARAGRAPH_CONTROLS, TEXT_CONTROLS } from '../../text/controls.ts';
import type { WordUi } from '../ui.ts';

export const off = ({ takesText, isReadOnly }: WordUi): Look => (takesText && !isReadOnly ? {} : { off: true });

const CASES: readonly (readonly [LetterCase, string])[] = [['sentence', 'Sentence case'], ['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Capitalize each word'], ['toggle', 'tOGGLE cASE']];

// Those that Word offers, for a document says which of its hundreds are for everyday use, and those that are in use.
export function styleOptions({ styles, body }: WordDocument): Option[] {
  const used = new Set(body.blocks.map((block) => ('props' in block ? (block.props as { style?: string } | undefined)?.style : undefined)));
  const shown = Object.entries(styles).filter(([id, { type, quick, hidden, custom, linked }]) => (type === 'paragraph' || (type === 'character' && !linked)) && !hidden && (quick || custom || used.has(id)));
  const rank = ({ priority = 99 }: Style): number => priority;
  return shown.sort(([, a], [, b]) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map(([value, style]) => ({ value, label: nameOf(style), style: looksOf(styles, value) }));
}
const nameOf = ({ name }: Style): string => name.charAt(0).toUpperCase() + name.slice(1);

// As far as a line of a list can show it.
function looksOf(styles: WordDocument['styles'], id: string): Option['style'] {
  let props: CharacterProps = {};
  for (let style = entryOf(styles, id), depth = 0; style && depth < 10; style = style.basedOn === undefined ? undefined : entryOf(styles, style.basedOn), depth++) props = { ...style.character, ...props };
  return {
    'font-weight': props.bold ? '700' : undefined, 'font-style': props.italic ? 'italic' : undefined, 'font-size': props.size ? `${Math.max(12, Math.min(20, props.size * 1.1))}px` : undefined,
    'text-decoration': props.underline && props.underline !== 'none' ? 'underline' : undefined, 'font-variant': props.caps === 'small' ? 'small-caps' : undefined,
  };
}

const HIGHLIGHTS: readonly (readonly [string, string])[] = [
  ['FFFF00', 'Yellow'], ['00FF00', 'Bright green'], ['00FFFF', 'Turquoise'], ['FF00FF', 'Pink'], ['0000FF', 'Blue'], ['FF0000', 'Red'], ['000080', 'Dark blue'], ['008080', 'Teal'], ['008000', 'Green'], ['800080', 'Violet'],
  ['800000', 'Dark red'], ['808000', 'Dark yellow'], ['808080', 'Gray'], ['C0C0C0', 'Light gray'], ['000000', 'Black'],
];

const style = (id: string, label: string, keys?: string): Control<WordUi> => ({
  id: `style-${id}`, label, group: 'Styles', one: true, ...(keys && { keys }), look: (ui) => ({ ...off(ui), on: ui.takesText && stylesOf(ui.document, ui.at).paragraph === id }), run: (ui) => ui.text((document, at) => applyStyle(document, at, id)),
});

export const WORD_TEXT: readonly Control<WordUi>[] = [
  ...TEXT_CONTROLS as readonly Control<WordUi>[],
  {
    id: 'style', label: 'Style', kind: 'select', width: 128, listWidth: 240, group: 'Styles', words: 'heading title normal',
    look(ui) {
      const { paragraph } = ui.takesText ? stylesOf(ui.document, ui.at) : {}, now = paragraph === undefined ? undefined : entryOf(ui.document.styles, paragraph);
      return { ...off(ui), value: now ? nameOf(now) : '' };
    },
    options: ({ document }) => styleOptions(document).map((option) => ({ ...option, value: option.label ?? option.value })),
    pick(ui, name) {
      const id = Object.entries(ui.document.styles).find(([, one]) => (one.type === 'paragraph' || one.type === 'character') && nameOf(one) === name)?.[0];
      if (id) ui.text((document, at) => applyStyle(document, at, id));
    },
  },
  style('Normal', 'Normal text', 'Mod+Alt+0'), style('Heading1', 'Heading 1', 'Mod+Alt+1'), style('Heading2', 'Heading 2', 'Mod+Alt+2'), style('Heading3', 'Heading 3', 'Mod+Alt+3'), style('Title', 'Title'), style('Subtitle', 'Subtitle'), style('Quote', 'Quote'),
  { id: 'styles', label: 'Styles', icon: icons.styles, group: 'Styles', words: 'new modify update format', look: (ui) => ({ on: ui.shell.hasSide('styles') }), run: async (ui) => { (await import('../sides/styles.ts')).showStyles(ui); } },
  {
    id: 'highlight', label: 'Highlight', icon: icons.highlight, kind: 'color', group: 'Text', none: 'No highlight', first: { rgb: 'FFFF00' }, words: 'marker background', look: off,
    palette: (ui) => ({ ...ui.palette, theme: [], standard: HIGHLIGHTS.map(([rgb, label]) => ({ label, css: `#${rgb}`, color: { rgb } })) }), pick: (ui, color) => ui.format({ highlight: color }),
  },
  { id: 'clear-formatting', label: 'Clear formatting', icon: icons.clear, group: 'Text', keys: 'Mod+Space', words: 'remove reset plain', look: off, run: (ui) => ui.text((document, at) => clearFormatting(document, at, at.anchor.offset === at.focus.offset ? 'all' : 'character')) },
  {
    id: 'case', label: 'Change case', icon: icons.letterCase, kind: 'menu', group: 'Text', words: 'upper lower capitals', look: off,
    entries: () => CASES.map(([to, label]) => ({ label, run: (ui) => ui.text((document, at) => changeCase(document, at, to)) })),
  },
  { id: 'font-dialog', label: 'Font settings', icon: icons.text, group: 'Text', words: 'spacing scale underline style raise', look: off, run: async (ui) => { await (await import('../dialogs/font.ts')).fontDialog(ui); } },
  { id: 'painter', label: 'Copy formatting', icon: icons.painter, group: 'Text', words: 'format painter brush', keys: 'Mod+Alt+C', look: (ui) => ({ ...off(ui), on: ui.painting }), run: (ui) => { ui.pickLook(); } },
];

const listLook = (kind: 'bullet' | 'number') => (ui: WordUi): Look => ({ ...off(ui), on: ui.takesText && listIn(ui.document, ui.at)?.kind === kind });
const inList = (ui: WordUi): Look => (ui.takesText && listIn(ui.document, ui.at) ? off(ui) : { off: true });

export const WORD_PARAGRAPH: readonly Control<WordUi>[] = [
  ...PARAGRAPH_CONTROLS as readonly Control<WordUi>[],
  { id: 'bullets', label: 'Bullets', icon: icons.bullets, group: 'Paragraph', keys: 'Mod+Shift+8', more: 'bullet-kinds', words: 'list', look: listLook('bullet'), run: (ui) => ui.text((document, at) => toggleList(document, at, 'bullet')) },
  { id: 'numbers', label: 'Numbering', icon: icons.numbers, group: 'Paragraph', keys: 'Mod+Shift+7', more: 'number-kinds', words: 'list ordered', look: listLook('number'), run: (ui) => ui.text((document, at) => toggleList(document, at, 'number')) },
  { id: 'bullet-kinds', label: 'Bullet styles', icon: icons.bullets, kind: 'panel', group: 'Paragraph', width: 260, look: off, panel: async (ui, close) => (await import('./list-kinds.ts')).bulletKinds(ui, close) },
  { id: 'number-kinds', label: 'Numbering styles', icon: icons.numbers, kind: 'panel', group: 'Paragraph', width: 330, look: off, panel: async (ui, close) => (await import('./list-kinds.ts')).numberKinds(ui, close) },
  { id: 'multilevel', label: 'Multilevel list', icon: icons.outline, group: 'Paragraph', words: 'outline', look: off, run: (ui) => ui.text((document, at) => toggleList(document, at, 'number', outlineLevels())) },
  { id: 'restart-list', label: 'Start numbering again', group: 'Paragraph', look: inList, run: (ui) => ui.text((document, at) => restartList(document, at)) },
  { id: 'continue-list', label: 'Continue numbering', group: 'Paragraph', look: inList, run: (ui) => ui.text((document, at) => continueList(document, at)) },
  { id: 'outdent', label: 'Decrease indent', icon: icons.outdent, group: 'Paragraph', keys: 'Mod+[', look: off, run: (ui) => { indent(ui, -1); } },
  { id: 'indent', label: 'Increase indent', icon: icons.indent, group: 'Paragraph', keys: 'Mod+]', look: off, run: (ui) => { indent(ui, 1); } },
  {
    id: 'line-spacing', label: 'Line spacing', icon: icons.lineSpacing, kind: 'menu', group: 'Paragraph', words: 'paragraph space before after', look: off,
    entries(ui) {
      const now = lineSpacingOf(ui), { spaceBefore, spaceAfter } = ui.formatting.paragraph.props, has = (space: unknown): boolean => space !== undefined && space !== 0;
      return [
        ...LINE_SPACINGS.map((multiple) => ({ label: `${multiple}`, on: now === multiple, one: true, run: () => { ui.formatParagraphs({ lineSpacing: { multiple } }); } })), '-',
        { label: has(spaceBefore) ? 'Remove space before' : 'Add space before', run: () => { ui.formatParagraphs({ spaceBefore: has(spaceBefore) ? 0 : 12 }); } },
        { label: has(spaceAfter) ? 'Remove space after' : 'Add space after', run: () => { ui.formatParagraphs({ spaceAfter: has(spaceAfter) ? 0 : 8 }); } }, '-', 'paragraph-dialog',
      ];
    },
  },
  { id: 'paragraph-dialog', label: 'Paragraph settings', icon: icons.paragraph, group: 'Paragraph', words: 'indent spacing keep widow tabs', look: off, run: async (ui) => { await (await import('../dialogs/paragraph.ts')).paragraphDialog(ui); } },
  {
    id: 'paragraph-shading', label: 'Paragraph shading', icon: icons.pageColor, kind: 'color', group: 'Paragraph', none: 'No shading', words: 'background fill', look: off,
    palette: ({ palette }) => palette, pick: (ui, color) => ui.formatParagraphs({ shading: color && { fill: color } }),
  },
  { id: 'paragraph-borders', label: 'Paragraph borders', icon: icons.outline, kind: 'menu', group: 'Paragraph', words: 'lines box', look: off, entries: async () => (await import('./borders.ts')).paragraphBorders() },
  { id: 'rtl', label: 'Right to left', icon: icons.rtl, group: 'Paragraph', words: 'arabic hebrew direction', look: (ui) => ({ ...off(ui), on: ui.takesText && (ui.formatting.paragraph.props.rtl ?? false) }), run: (ui) => { ui.formatParagraphs({ rtl: ui.formatting.paragraph.props.rtl ? null : true }); } },
  { id: 'drop-cap', label: 'Drop cap', icon: icons.dropCap, kind: 'menu', group: 'Paragraph', words: 'initial large letter', look: off, entries: async () => { const { setDropCap } = await import('../../../word/edit/effects.ts'); return [
    { label: 'None', run: (ui) => ui.text((document, at) => setDropCap(document, at, null)) }, { label: 'In the text', run: (ui) => ui.text((document, at) => setDropCap(document, at, { kind: 'drop', lines: 3 })) },
    { label: 'In the margin', run: (ui) => ui.text((document, at) => setDropCap(document, at, { kind: 'margin', lines: 3 })) },
  ]; } },
  { id: 'move-up', label: 'Move paragraph up', icon: base.up, group: 'Paragraph', keys: 'Alt+Shift+Up', look: off, run: async (ui) => { const { moveParagraphs } = await import('../../../word/edit/outline.ts'); ui.text((document, at) => moveParagraphs(document, at, -1)); } },
  { id: 'move-down', label: 'Move paragraph down', icon: base.down, group: 'Paragraph', keys: 'Alt+Shift+Down', look: off, run: async (ui) => { const { moveParagraphs } = await import('../../../word/edit/outline.ts'); ui.text((document, at) => moveParagraphs(document, at, 1)); } },
];

// Items of a list go a level in or out, all else by the width of a tab.
function indent(ui: WordUi, direction: -1 | 1): void {
  ui.text((document, at) => (listIn(document, at) ? indentList(document, at, direction) : indentParagraphs(document, at, direction)));
}

export const clearParagraph = (ui: WordUi): boolean => ui.text((document, at) => formatParagraphs(document, at, { align: null, indentStart: null, indentEnd: null, indentFirst: null, spaceBefore: null, spaceAfter: null, lineSpacing: null }));
