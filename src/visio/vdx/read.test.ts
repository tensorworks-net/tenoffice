import { expect, test } from 'vitest';
import { read } from './read.ts';

const faces = '<FaceNames><FaceName ID="3" Name="Example typeface"/></FaceNames>';
const drawing = (content: string): Uint8Array => new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">${content}</VisioDocument>`);

test('taking completed pages and masters preserves group IDs, late fonts and surrounding XML', () => {
  const master = `<Masters><Master ID="1"><Shapes><Shape ID="7">
    <Char IX="0"><Font>3</Font></Char>
  </Shape></Shapes><Icon>AAAA</Icon></Master></Masters>`;
  const pages = `<Pages><Page ID="11"><Shapes><Shape ID="2" Type="Group">
    <Shapes><Shape Master="1"/><Shape ID="2"/></Shapes></Shape>
    <Shape ID="5"><Text>Test</Text><Char IX="0"><Font>3</Font></Char></Shape>
  </Shapes><Connects><Connect FromSheet="2" FromCell="BeginX" ToSheet="5"/></Connects></Page>
  <Page ID="12"><Shapes><Shape ID="2"/></Shapes></Page></Pages>`;
  const complete = read(drawing(faces + master + pages));
  expect(complete).toEqual(read(drawing(master + faces + pages)));
  expect(complete).toEqual(read(drawing(master + pages + faces)));
  expect(complete.masters[0]!.extra).toContain('Icon>');
  expect(complete.pages).toMatchObject([
    { shapes: [{ id: '2', shapes: [{ id: '6' }, { id: '7' }] }, { id: '5', sections: { Character: { rows: { 0: { cells: { Font: { value: 'Example typeface' } } } } } } }], connects: [{ from: '2', to: '5' }] },
    { shapes: [{ id: '2' }] },
  ]);
});
