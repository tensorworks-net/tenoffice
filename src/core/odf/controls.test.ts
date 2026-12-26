import { expect, test } from 'vitest';
import { forOffice } from '../drawing/object-charts.ts';
import type { ObjectFrame, Shape } from '../drawing/model.ts';
import { child, parseXml } from '../package/xml.ts';
import { plainText } from '../text/text.ts';
import { drawingIds, type OdfInput } from './context.ts';
import { controlsIn } from './controls.ts';
import { OdfMediaReader } from './media.ts';
import { OdfFile } from './package.ts';
import { readDrawing } from './shapes.ts';
import { OdfStyles } from './styles.ts';

const NAMESPACES = Object.entries({ office: 'office', form: 'form', draw: 'drawing', svg: 'svg-compatible', style: 'style', fo: 'xsl-fo-compatible', text: 'text' })
  .map(([prefix, name]) => `xmlns:${prefix}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');

function shown(control: string, style = ''): { readonly drawing: ObjectFrame; readonly shape: Shape; readonly text: string } {
  const root = parseXml(`<office:document ${NAMESPACES}><office:automatic-styles><style:style style:name="g" style:family="graphic"><style:graphic-properties ${style}/></style:style>
    <style:style style:name="P" style:family="paragraph"><style:text-properties fo:font-size="11pt"/></style:style></office:automatic-styles>
    <office:text><office:forms><form:form form:name="F">${control}</form:form></office:forms><draw:control draw:style-name="g" draw:text-style-name="P" draw:control="c" svg:width="60pt" svg:height="20pt"/></office:text></office:document>`);
  const file = OdfFile.flat(root), text = child(root, 'office:text')!;
  const input: OdfInput = { file, styles: OdfStyles.read(file).content, media: new OdfMediaReader(), id: drawingIds(), controls: controlsIn(text), warn: () => {}, text: () => ({ text: { blocks: [] }, body: {} }) };
  const drawing = readDrawing(child(text, 'draw:control')!, input) as ObjectFrame;
  return { drawing, shape: drawing.instead!, text: plainText(drawing.instead!.text!) };
}

test('form controls are shown as what they look like and kept as they are', () => {
  const { drawing, shape, text } = shown('<form:listbox form:id="c" form:dropdown="true"><form:option form:label="Failed"/><form:option form:label="Passed" form:current-selected="true"/></form:listbox>', 'fo:border="solid #ff0000"');
  expect(text).toBe('Passed');
  expect(shape).toMatchObject({ type: 'shape', line: { fill: { color: { rgb: 'FF0000' } } }, frame: { width: 60, height: 20 } });
  expect(shape.text!.blocks[0]).toMatchObject({ content: [{ props: { size: 11 } }] });
  expect(drawing.extra).toContain('draw:control="c"');
});

test('what is written on them', () => {
  expect(shown('<form:checkbox form:id="c" form:label="Yes" form:current-state="checked"/>').text).toBe('☒ Yes');
  expect(shown('<form:radio xml:id="c" form:label="No"/>').text).toBe('○ No');
  expect(shown('<form:listbox form:id="c"><form:option form:label="a"/><form:option form:label="b"/></form:listbox>').text).toBe('a\nb');
  expect(shown('<form:text form:id="c" form:value="usual" form:current-value="now"/>').text).toBe('now');
  expect(shown('<form:textarea form:id="c"><text:p>one</text:p><text:p>two</text:p></form:textarea>').text).toBe('one\ntwo');
  expect(shown('<form:time form:id="c" form:current-value="PT9H05M00S"/>').text).toBe('09:05');
  expect(shown('<form:number form:id="c" form:current-value="12.5"/>').text).toBe('12.50');
  expect(shown('<form:button form:id="c" form:label="Go"/>').shape.fill).toEqual({ type: 'solid', color: { rgb: 'C0C0C0' } });
});

test('formats without them get the shape', () => {
  const { drawing, shape } = shown('<form:button form:id="c" form:label="Go"/>');
  expect(forOffice(drawing)).toEqual({ ...shape, id: drawing.id });
  expect(forOffice({ ...drawing, extra: '<p:control/>' })).toMatchObject({ type: 'object' });
});
