// The link of a shape, which .xls and .doc have among its properties. In .ppt it is a record of its own.
import type { Drawing } from '../../drawing/model.ts';
import { Reader, Writer } from '../biff/bytes.ts';
import { readHyperlink, writeHyperlink } from '../hyperlink.ts';
import type { ArtProps } from './properties.ts';

export function withLink<D extends Drawing>(drawing: D, { pihlShape, wzTooltip }: ArtProps): D {
  if (!(pihlShape instanceof Uint8Array)) return drawing;
  try {
    const { link } = readHyperlink(new Reader(pihlShape));
    return link.url === undefined && link.anchor === undefined ? drawing
      : { ...drawing, link: { ...link, ...(typeof wzTooltip === 'string' && wzTooltip && { tooltip: wzTooltip }) } };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return drawing;
  }
}

export const linkProps = ({ link }: Drawing): ArtProps => ({
  ...(link && { pihlShape: writeHyperlink(new Writer(), link).copy() }), ...(link?.tooltip && { wzTooltip: link.tooltip }),
});
