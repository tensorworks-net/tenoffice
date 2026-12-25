// Properties of text laid over others.
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import type { TextLevel } from './model.ts';

export function mergeCharacter(below: CharacterProps, above: CharacterProps | undefined): CharacterProps {
  if (!above) return below;
  const merged = { ...below, ...above, ...(above.font && { font: { ...below.font, ...above.font } }) };
  if (above.color && !above.fill) delete (merged as { fill?: unknown }).fill; // the two are one property in the file
  return merged;
}

export const mergeParagraph = (below: ParagraphProps, above: ParagraphProps | undefined): ParagraphProps =>
  (above ? { ...below, ...above, ...(below.bullet && above.bullet && { bullet: { ...below.bullet, ...above.bullet } }) } : below);

export const mergeLevel = ({ paragraph, character }: TextLevel, above: TextLevel | undefined): TextLevel => ({
  ...((paragraph ?? above?.paragraph) && { paragraph: mergeParagraph(paragraph ?? {}, above?.paragraph) }),
  ...((character ?? above?.character) && { character: mergeCharacter(character ?? {}, above?.character) }),
});
