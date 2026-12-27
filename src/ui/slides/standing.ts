// What is written on a master or a layout only says 'Click to edit Master title style': how it looks is what counts, and that is for the
// slides that stand on it. So formatting of a whole paragraph there becomes the look of its level in that place, which they inherit.
import { applyAll, get, type Edit, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { ListStyle, Shape, TextLevel } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { isParagraph, plainText, type Paragraph } from '../../core/text/text.ts';
import type { Presentation } from '../../slides/model.ts';

type Props = Readonly<Record<string, unknown>>;
const OWN = new Set(['level', 'link', 'language', 'languages']); // of this text and not of its place

export function standingLooks<S>(document: Presentation, edit: Edit<S>): Edit<S> {
  const places = new Map<string, Path>();
  for (const { path } of edit.ops) if ((path[0] === 'masters' || path[0] === 'layouts') && path[2] === 'shapes' && typeof path[3] === 'number') places.set(path.slice(0, 4).join('/'), path.slice(0, 4));
  if (!places.size) return edit;
  const draft = new Draft(applyAll(document, edit.ops));
  for (const path of places.values()) {
    const before = get(document, path) as Shape | undefined, after = draft.get<Shape>(path);
    if (!after?.placeholder || !after.text || !before?.text || before.text === after.text || plainText(before.text) !== plainText(after.text)) continue;
    let look = after.listStyle, hasChanged = false;
    const blocks = after.text.blocks.map((block, i) => {
      const old = before.text!.blocks[i];
      if (!isParagraph(block) || !isParagraph(old)) return block;
      const character = shared(old, block), paragraph = changed(old.props as Props, block.props as Props);
      if (!Object.keys(character).length && !Object.keys(paragraph).length) return block;
      hasChanged = true;
      look = withLook(look, block.props.level ?? 0, character, paragraph);
      return { ...block, props: without(block.props as Props, paragraph), content: block.content.map((inline) => ({ ...inline, props: without(inline.props as Props, character) })), ...(block.mark && { mark: without(block.mark as Props, character) }) } as Paragraph;
    });
    if (!hasChanged) continue;
    draft.set([...path, 'text'], { ...after.text, blocks });
    draft.set([...path, 'listStyle'], look);
  }
  return draft.ops.length ? { ops: [...edit.ops, ...draft.ops], selection: edit.selection } : edit;
}

const changed = (before: Props, after: Props): Props => Object.fromEntries(Object.entries(after).filter(([key, value]) => !OWN.has(key) && value !== undefined && !equal(entryOf(before, key), value)));
const without = (props: Props, keys: Props): Props => Object.fromEntries(Object.entries(props).filter(([key]) => !Object.hasOwn(keys, key)));

// What all letters of the paragraph have got.
function shared(before: Paragraph, after: Paragraph): Props {
  const [first, ...rest] = after.content.map(({ props }) => props as Props);
  if (!first) return after.mark ? changed((before.mark ?? {}) as Props, after.mark as Props) : {};
  const all = Object.entries(first).filter(([key, value]) => !OWN.has(key) && value !== undefined && rest.every((props) => equal(entryOf(props, key), value)));
  return Object.fromEntries(all.filter(([key, value]) => before.content.some(({ props }) => !equal(entryOf(props as Props, key), value))));
}

function withLook(style: ListStyle | undefined, level: number, character: Props, paragraph: Props): ListStyle {
  const levels: TextLevel[] = [...style?.levels ?? []];
  while (levels.length <= level) levels.push({});
  const now = levels[level]!;
  levels[level] = { ...now, ...(Object.keys(paragraph).length && { paragraph: { ...now.paragraph, ...paragraph } }), ...(Object.keys(character).length && { character: { ...now.character, ...character } }) };
  return { ...style, levels };
}
