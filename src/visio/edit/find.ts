// Finding and replacing in all texts of a drawing, page after page, and on a page in the order in which its shapes stand. What a shape
// only has from its master is not looked at: it could not be changed there.
import type { Edit, Path } from '../../core/document/op.ts';
import * as common from '../../core/text/edit/index.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { TEXT } from './text.ts';

export type { Match, Query, Replacement } from '../../core/text/edit/find.ts';

function* textsOf(shapes: readonly VisioShape[], list: Path): Generator<Path> {
  for (const [i, shape] of shapes.entries()) {
    if (shape.shapes) yield* textsOf(shape.shapes, [...list, i, 'shapes']);
    if (shape.text) yield [...list, i, 'text'];
  }
}

export const find = (drawing: VisioDocument, query: common.Query): common.Match[] =>
  drawing.pages.flatMap(({ shapes }, i) => [...textsOf(shapes, ['pages', i, 'shapes'])].flatMap((path) => common.find(drawing, query, TEXT, path)));

export { replace } from '../../core/text/edit/index.ts';
export function replaceAll<S>(drawing: VisioDocument, selection: S, query: common.Query, replacement: common.Replacement): Edit<S> & { readonly count: number } {
  const matches = find(drawing, query);
  return { ...common.replace(drawing, selection, matches, query, replacement), count: matches.length };
}

// The next match after a place, or before it, going round at the end. `page`: where one begins who is not writing.
export function findNext(drawing: VisioDocument, selection: TextSelection | undefined, query: common.Query, direction: 1 | -1 = 1, page = 0): TextSelection | undefined {
  const matches = find(drawing, query), last = matches.length - 1;
  if (last < 0) return undefined;
  const texts = drawing.pages.flatMap(({ shapes }, i) => [...textsOf(shapes, ['pages', i, 'shapes'])]).map((path) => path.join('/')), at = (path: Path): number => texts.indexOf(path.join('/'));
  if (!selection) { const first = matches.findIndex(({ path }) => (path[1] as number) >= page); return common.selectOf(matches[direction > 0 ? Math.max(0, first) : first > 0 ? first - 1 : last]!); }
  const { path } = selection.focus, here = at(path), from = Math.min(selection.anchor.offset, selection.focus.offset), to = Math.max(selection.anchor.offset, selection.focus.offset);
  const compare = (match: common.Match): number => at(match.path) - here || (match.from >= to ? 1 : match.to <= from ? -1 : 0);
  return common.selectOf(direction > 0 ? matches.find((match) => compare(match) > 0) ?? matches[0]! : matches.findLast((match) => compare(match) < 0) ?? matches[last]!);
}
