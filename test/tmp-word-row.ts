import { paragraph, richText } from '../src/core/text/text.ts';
import { lay, wordDocument } from '../src/word/layout/testing.ts';
import { layStory } from '../src/word/layout/flow.ts';
const layout = lay(wordDocument([paragraph('a\vb\vc')])), { context } = layout, { facts } = layout.pages[0]!;
for (const occupied of [true, false]) {
  const flowed = layStory({ context, facts, x: 0, y: 0, width: 50, height: 10, spaceAbove: true, occupied }, context.source.story(richText('a\vb\vc')));
  console.log(occupied, flowed.next, flowed.fragment.blocks.length, flowed.bottom, (flowed.fragment.blocks[0] as { last?: number })?.last);
}
