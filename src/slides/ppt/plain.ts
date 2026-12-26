// What stands in the text of a .ppt for things in a text that it has no record for: the characters that they show. And which
// text is none there.
import type { Shape, TextField, TextMath } from '../../core/drawing/model.ts';
import { dressed } from '../../core/math/dressed.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { readLook } from '../../core/math/look.ts';
import { nodesIn } from '../../core/math/model.ts';
import { equationIn } from '../../core/math/omml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Embed } from '../../core/text/text.ts';

// Text along a path is written with the shape, see `propertiesOf`: there it is no text to edit. That of a placeholder is written
// as if it was straight, for it is the slide's title to older versions and to others, who look for it there.
export const isWordArt = ({ body, placeholder }: Pick<Shape, 'body' | 'placeholder'>): boolean => !placeholder && body?.warp !== undefined && body.warp.preset !== 'textNoShape';

// Formulas came with PowerPoint 2010. In a line they are as one types them there: x^2/(a+b). Bold letters are letters of
// their own in it, also if they are so by `props`, what was given to the formula as a whole.
export function plainOf(embed: Embed | undefined, props: CharacterProps = {}): string {
  if (embed?.type === 'field') return (embed as TextField).text ?? '';
  if (embed?.type !== 'math') return '';
  const math = embed as TextMath;
  return toLinear(equationIn({ ...math, omml: dressed(math.omml, props) }));
}

// A formula has its size and color inside, unless it was given one as a whole: those of its first letters stand for all.
export function lookOf(embed: Embed | undefined): CharacterProps {
  if (embed?.type !== 'math') return {};
  for (const line of equationIn(embed as TextMath).lines) {
    for (const node of nodesIn(line)) if (node.type === 'run' && node.look) return readLook(node.look) ?? {};
  }
  return {};
}
