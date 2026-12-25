// The colors of a chart as a part beside it (cs:colorStyle), which style.ts reads.
import type { Color } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import { writeColor } from '../../drawing/ooxml/color.ts';
import { writeXml, xml } from '../../package/xml.ts';
import type { StyleSheet } from '../model.ts';

export const writeColorSheet = ({ colors, variations, method = 'cycle' }: Pick<StyleSheet, 'colors' | 'variations'> & { readonly method?: string }): Media => ({
  type: 'application/vnd.ms-office.chartcolorstyle+xml',
  data: new TextEncoder().encode(writeXml(xml('cs:colorStyle', { meth: method, id: 10 }, [
    ...colors.map((color: Color) => writeColor(color)), ...variations.map((changes) => ({ ...writeColor({ theme: 'phClr', changes }), name: 'cs:variation', attributes: {} })),
  ]))),
});
