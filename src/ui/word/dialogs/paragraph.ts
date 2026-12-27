// All that can be said of paragraphs.
import type { LineSpacing, ParagraphProps, Spacing } from '../../../core/text/properties.ts';
import type { Patch } from '../../../core/text/delta.ts';
import { ask } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

const pointsOf = (spacing: Spacing | undefined): number => (typeof spacing === 'number' ? spacing : spacing === undefined || spacing === 'auto' ? 0 : spacing.lines * 12);

export async function paragraphDialog(ui: WordUi): Promise<void> {
  const { props } = ui.formatting.paragraph, { indentFirst = 0, lineSpacing = { multiple: 1 } } = props;
  const kind = 'multiple' in lineSpacing ? 'multiple' : 'atLeast' in lineSpacing ? 'atLeast' : 'exactly', amount = Object.values(lineSpacing)[0] as number;
  const before = {
    align: ({ left: 'start', right: 'end' } as Readonly<Record<string, string>>)[props.align ?? 'start'] ?? props.align ?? 'start', indentStart: props.indentStart ?? 0, indentEnd: props.indentEnd ?? 0, special: indentFirst > 0 ? 'first' : indentFirst < 0 ? 'hanging' : 'none', by: Math.abs(indentFirst),
    spaceBefore: pointsOf(props.spaceBefore), spaceAfter: pointsOf(props.spaceAfter), kind, amount, contextualSpacing: props.contextualSpacing ?? false, widowControl: props.widowControl ?? false, keepWithNext: props.keepWithNext ?? false, keepLines: props.keepLines ?? false, pageBreakBefore: props.pageBreakBefore ?? false,
  };
  const given = await ask(ui.kit, 'Paragraph', {
    fields: {
      align: { kind: 'choice', label: 'Alignment', value: before.align, options: [['start', 'Left'], ['center', 'Center'], ['end', 'Right'], ['justify', 'Justified'], ['distribute', 'Spread out']] },
      indentStart: { kind: 'number', label: 'Indent left', unit: 'length', value: before.indentStart, half: true }, indentEnd: { kind: 'number', label: 'Indent right', unit: 'length', value: before.indentEnd, half: true },
      special: { kind: 'choice', label: 'First line', value: before.special, options: [['none', 'As the others'], ['first', 'Indented'], ['hanging', 'Hanging']], half: true }, by: { kind: 'number', label: 'By', unit: 'length', value: before.by, min: 0, half: true },
      spaceBefore: { kind: 'number', label: 'Space before', unit: 'pt', value: before.spaceBefore, min: 0, step: 6, half: true }, spaceAfter: { kind: 'number', label: 'Space after', unit: 'pt', value: before.spaceAfter, min: 0, step: 6, half: true },
      kind: { kind: 'choice', label: 'Line spacing', value: before.kind, options: [['multiple', 'Times a line'], ['atLeast', 'At least (pt)'], ['exactly', 'Exactly (pt)']], half: true }, amount: { kind: 'number', label: 'Of', value: before.amount, min: 0.06, step: 0.05, half: true },
      contextualSpacing: { kind: 'check', label: 'No space between the same style', value: before.contextualSpacing }, widowControl: { kind: 'check', label: 'No single lines at the edge of a page', value: before.widowControl }, keepWithNext: { kind: 'check', label: 'Keep with next', value: before.keepWithNext },
      keepLines: { kind: 'check', label: 'Keep lines together', value: before.keepLines }, pageBreakBefore: { kind: 'check', label: 'Page break before', value: before.pageBreakBefore },
    },
  });
  if (!given) return;
  const { special, by = 0, kind: how, amount: of = 1, ...others } = given, changed = Object.fromEntries(Object.entries(others).filter(([name, value]) => value !== before[name as keyof typeof before])) as Patch<ParagraphProps>;
  ui.formatParagraphs({
    ...changed, ...((special !== before.special || by !== before.by) && { indentFirst: special === 'first' ? by : special === 'hanging' ? -by : 0 }), ...((how !== before.kind || of !== before.amount) && { lineSpacing: { [how]: of } as unknown as LineSpacing }),
  });
}
