// VisFromParts. Some producers, including Lucidchart, give the part
// number alone. Keep the original record when interpreting it.
import type { Connect } from '../model.ts';

export function fromCellOf({ fromCell, fromPart }: Connect): string | undefined {
  if (fromCell) return fromCell;
  switch (fromPart) {
    case 7: case 9: return 'BeginX';
    case 8: return 'BeginY';
    case 10: case 12: return 'EndX';
    case 11: return 'EndY';
    case 14: return 'PinX';
    default: return undefined;
  }
}
