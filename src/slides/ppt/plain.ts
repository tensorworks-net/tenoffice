// What stands in the text of a .ppt for things in a text that it has no record for: the characters that they show.
import type { TextField, TextMath } from '../../core/drawing/model.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { readLook } from '../../core/math/look.ts';
import { nodesIn } from '../../core/math/model.ts';
import { equationIn } from '../../core/math/omml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Embed } from '../../core/text/text.ts';

// Formulas came with PowerPoint 2010. In a line they are as one types them there: x^2/(a+b).
export function plainOf(embed: Embed | undefined): string {
  if (embed?.type === 'field') return (embed as TextField).text ?? '';
  return embed?.type === 'math' ? toLinear(equationIn(embed as TextMath)) : '';
}

// A formula has its size and color inside, unless it was given one as a whole: those of its first letters stand for all.
export function lookOf(embed: Embed | undefined): CharacterProps {
  if (embed?.type !== 'math') return {};
  for (const line of equationIn(embed as TextMath).lines) {
    for (const node of nodesIn(line)) if (node.type === 'run' && node.look) return readLook(node.look) ?? {};
  }
  return {};
}
