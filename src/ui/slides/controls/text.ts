// Letters and paragraphs on slides. What the three applications have in common is in ui/text.
import type { Bullet } from '../../../core/text/properties.ts';
import { changeCase, type LetterCase } from '../../../core/text/edit/case.ts';
import { setBody } from '../../../core/drawing/edit/look.ts';
import type { Patch } from '../../../core/text/delta.ts';
import type { TextBody } from '../../../core/drawing/model.ts';
import { clearFormatting, indentParagraphs, toggleBullets } from '../../../slides/edit/text.ts';
import { bodyOf } from '../../../slides/resolve/index.ts';
import type { Control, Look } from '../../kit/control.ts';
import { h, onPress } from '../../kit/dom.ts';
import * as table from '../../kit/icons/table.ts';
import * as icons from '../../kit/icons/text.ts';
import { columns } from '../../kit/icons/page.ts';
import { LINE_SPACINGS, lineSpacingOf, PARAGRAPH_CONTROLS, TEXT_CONTROLS } from '../../text/controls.ts';
import type { SlidesUi } from '../ui.ts';

export const off = ({ takesText, isReadOnly }: SlidesUi): Look => (takesText && !isReadOnly ? {} : { off: true });

const CASES: readonly (readonly [LetterCase, string])[] = [['sentence', 'Sentence case'], ['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Capitalize each word'], ['toggle', 'tOGGLE cASE']];
const BULLETS: readonly (readonly [string, string, string?])[] = [['•', 'Dot', 'Arial'], ['o', 'Ring', 'Courier New'], ['▪', 'Square', 'Arial'], ['–', 'Dash', 'Arial'], ['➢', 'Arrowhead'], ['→', 'Arrow', 'Arial'], ['✓', 'Check'], ['❖', 'Diamonds'], ['★', 'Star'], ['♦', 'Diamond', 'Arial']];
const NUMBERS: readonly (readonly [string, readonly string[]])[] = [
  ['arabicPeriod', ['1.', '2.', '3.']], ['arabicParenR', ['1)', '2)', '3)']], ['alphaUcPeriod', ['A.', 'B.', 'C.']], ['alphaLcParenR', ['a)', 'b)', 'c)']], ['romanUcPeriod', ['I.', 'II.', 'III.']], ['romanLcPeriod', ['i.', 'ii.', 'iii.']],
];

const bulletOf = (ui: SlidesUi): Bullet['type'] => (ui.takesText ? ui.formatting.paragraph.props.bullet?.type ?? 'none' : 'none');
const give = (ui: SlidesUi, bullet?: Bullet): boolean => ui.text((document, at, context) => toggleBullets(document, at, bullet, context));
const NUMBERED: Bullet = { type: 'number', scheme: 'arabicPeriod' };

function bulletKinds(ui: SlidesUi, close: () => void): Node {
  return h('div', { class: 'to-gallery', style: { '--columns': '5' } }, ...BULLETS.map(([text, label, font]) => {
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, style: { 'font-size': '18px', 'min-height': '44px' } }, text === 'o' ? '◦' : text);
    onPress(tile, () => { close(); ui.formatParagraphs({ bullet: { type: 'character', text, ...(font && { font }) }, ...hanging(ui) }); });
    return tile;
  }));
}
function numberKinds(ui: SlidesUi, close: () => void): Node {
  return h('div', { class: 'to-gallery', style: { '--columns': '3' } }, ...NUMBERS.map(([scheme, lines]) => {
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': lines.join(' '), style: { display: 'grid', gap: '3px', padding: '8px 10px', 'font-size': '12px' } },
      ...lines.map((line) => h('span', { style: { display: 'flex', gap: '6px', 'align-items': 'center' } }, line, h('i', { style: { flex: '1', height: '1px', background: 'currentColor', opacity: '0.5' } }))));
    onPress(tile, () => { close(); ui.formatParagraphs({ bullet: { type: 'number', scheme }, ...hanging(ui) }); });
    return tile;
  }));
}
// Room for the sign, where there is none yet.
function hanging(ui: SlidesUi): { readonly indentStart?: number; readonly indentFirst?: number } {
  const { indentStart = 0, indentFirst = 0 } = ui.formatting.paragraph.props;
  return indentFirst < 0 ? {} : { indentStart: indentStart + 22.5, indentFirst: -22.5 };
}

const hasBody = ({ drawn, isReadOnly }: SlidesUi): Look => (!isReadOnly && drawn.some(({ type }) => type === 'shape') ? {} : { off: true });
const bodyNow = (ui: SlidesUi): TextBody => { const shape = ui.drawn.find((drawing) => drawing.type === 'shape'); return shape && ui.sheet ? bodyOf(shape, ui.sheet) : {}; };
const body = (ui: SlidesUi, change: Patch<TextBody>): boolean => ui.drawings((document, selection) => setBody(document, selection, change));
const ANCHORS = [['top', 'Top', table.top], ['center', 'Middle', table.middle], ['bottom', 'Bottom', table.bottom]] as const;
const DIRECTIONS = [['horizontal', 'Across'], ['rotated90', 'Turned right'], ['rotated270', 'Turned left'], ['stacked', 'Letter below letter']] as const;
const FITS = [['none', 'Leave as it is'], ['text', 'Make text smaller'], ['shape', 'Make shape larger']] as const;

export const SLIDES_TEXT: readonly Control<SlidesUi>[] = [
  ...TEXT_CONTROLS as readonly Control<SlidesUi>[],
  { id: 'highlight', label: 'Highlight', icon: icons.highlight, kind: 'color', group: 'Text', none: 'No highlight', first: { rgb: 'FFFF00' }, words: 'marker background', look: off, palette: ({ palette }) => palette, pick: (ui, color) => { ui.format({ highlight: color }); } },
  { id: 'clear-formatting', label: 'Clear formatting', icon: icons.clear, group: 'Text', keys: 'Mod+Space', words: 'remove reset plain', look: off, run: (ui) => ui.text((document, at, context) => clearFormatting(document, at, context)) },
  { id: 'case', label: 'Change case', icon: icons.letterCase, kind: 'menu', group: 'Text', words: 'upper lower capitals', look: off, entries: () => CASES.map(([to, label]) => ({ label, run: (ui) => ui.text((document, at, context) => changeCase(document, at, context, to)) })) },
  { id: 'painter', label: 'Copy formatting', icon: icons.painter, group: 'Text', words: 'format painter brush', keys: 'Mod+Alt+C', look: (ui) => ({ ...(!ui.isReadOnly && (ui.takesText || ui.drawn.length) ? {} : { off: true }), on: ui.painter !== undefined }), run: async (ui) => { (await import('../painter.ts')).pickLook(ui); } },

  ...PARAGRAPH_CONTROLS as readonly Control<SlidesUi>[],
  { id: 'bullets', label: 'Bullets', icon: icons.bullets, group: 'Paragraph', keys: 'Mod+Shift+8', more: 'bullet-kinds', words: 'list', look: (ui) => ({ ...off(ui), on: bulletOf(ui) === 'character' }), run: (ui) => give(ui, bulletOf(ui) === 'character' ? ui.formatting.paragraph.props.bullet : undefined) },
  { id: 'numbers', label: 'Numbering', icon: icons.numbers, group: 'Paragraph', keys: 'Mod+Shift+7', more: 'number-kinds', words: 'list ordered', look: (ui) => ({ ...off(ui), on: bulletOf(ui) === 'number' }), run: (ui) => give(ui, (bulletOf(ui) === 'number' && ui.formatting.paragraph.props.bullet) || NUMBERED) },
  { id: 'bullet-kinds', label: 'Bullet styles', icon: icons.bullets, kind: 'panel', group: 'Paragraph', width: 260, look: off, panel: bulletKinds },
  { id: 'number-kinds', label: 'Numbering styles', icon: icons.numbers, kind: 'panel', group: 'Paragraph', width: 330, look: off, panel: numberKinds },
  { id: 'outdent', label: 'Decrease level', icon: icons.outdent, group: 'Paragraph', keys: 'Mod+[', words: 'indent outline', look: off, run: (ui) => ui.text((document, at, context) => indentParagraphs(document, at, -1, context)) },
  { id: 'indent', label: 'Increase level', icon: icons.indent, group: 'Paragraph', keys: 'Mod+]', words: 'indent outline', look: off, run: (ui) => ui.text((document, at, context) => indentParagraphs(document, at, 1, context)) },
  {
    id: 'line-spacing', label: 'Line spacing', icon: icons.lineSpacing, kind: 'menu', group: 'Paragraph', words: 'paragraph space before after', look: off,
    entries(ui) {
      const now = lineSpacingOf(ui), before = ui.formatting.paragraph.props.spaceBefore, after = ui.formatting.paragraph.props.spaceAfter, has = (space: unknown): boolean => space !== undefined && space !== 0;
      return [
        ...[0.9, ...LINE_SPACINGS].map((multiple) => ({ label: `${multiple}`, on: now === multiple, one: true, run: () => { ui.formatParagraphs({ lineSpacing: { multiple } }); } })), '-',
        { label: has(before) ? 'Remove space before' : 'Add space before', run: () => { ui.formatParagraphs({ spaceBefore: has(before) ? 0 : 10 }); } }, { label: has(after) ? 'Remove space after' : 'Add space after', run: () => { ui.formatParagraphs({ spaceAfter: has(after) ? 0 : 10 }); } },
      ];
    },
  },
  { id: 'rtl', label: 'Right to left', icon: icons.rtl, group: 'Paragraph', words: 'arabic hebrew direction', look: (ui) => ({ ...off(ui), on: ui.takesText && (ui.formatting.paragraph.props.rtl ?? false) }), run: (ui) => { ui.formatParagraphs({ rtl: ui.formatting.paragraph.props.rtl ? null : true }); } },
  { id: 'text-anchor', label: 'Align in shape', icon: table.middle, kind: 'menu', group: 'Paragraph', words: 'vertical top middle bottom', look: hasBody, entries: (ui) => ANCHORS.map(([anchor, label, icon]) => ({ label, icon, on: (bodyNow(ui).anchor ?? 'top') === anchor, one: true, run: () => body(ui, { anchor }) })) },
  { id: 'text-direction', label: 'Text direction', icon: table.direction, kind: 'menu', group: 'Paragraph', words: 'vertical turn stacked', look: hasBody, entries: (ui) => DIRECTIONS.map(([direction, label]) => ({ label, on: (bodyNow(ui).direction ?? 'horizontal') === direction, one: true, run: () => body(ui, { direction }) })) },
  { id: 'text-columns', label: 'Columns', icon: columns, kind: 'menu', group: 'Paragraph', words: 'two three', look: hasBody, entries: (ui) => [1, 2, 3, 4].map((count) => ({ label: count === 1 ? 'One column' : `${count} columns`, on: (bodyNow(ui).columns ?? 1) === count, one: true, run: () => body(ui, { columns: count, columnGap: count > 1 ? 14.4 : null }) })) },
  { id: 'text-fit', label: 'When text does not fit', icon: table.fit, kind: 'menu', group: 'Paragraph', words: 'autofit shrink overflow resize', look: hasBody, entries: (ui) => FITS.map(([type, label]) => ({ label, on: (bodyNow(ui).fit?.type ?? 'none') === type, one: true, run: () => body(ui, { fit: { type } }) })) },
];
