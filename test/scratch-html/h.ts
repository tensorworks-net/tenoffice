import { readFileSync } from 'node:fs';
import { read } from '../../src/word/html/read.ts';
import { isParagraph, type RichText } from '../../src/core/text/text.ts';
const file = process.argv[2]!, d = read(file === '-' ? readFileSync(0, 'utf8') : file.startsWith('<') ? file : new Uint8Array(readFileSync(file)));
const j = (x: unknown): string => { const s = JSON.stringify(x); return s === '{}' ? '' : s; };
const show = (t: RichText, pad: string): void => {
  for (const b of t.blocks) {
    if (isParagraph(b)) {
      console.log(`${pad}P ${j(b.props)}`);
      for (const { text, embed, props } of b.content) {
        if (text !== undefined) console.log(`${pad}  ${JSON.stringify(text)} ${j(props)}`);
        else { const { content, base, text: over, ...e } = embed as never as Record<string, unknown>; console.log(`${pad}  <${j(e)}> ${j(props)}`); for (const inner of [content, base, over]) if (inner) show(inner as RichText, pad + '    '); }
      }
    } else if (b.type === 'table') {
      const { props, columns, rows } = b as never as { props: object; columns: number[]; rows: { props: object; cells: { props: object; content: RichText }[] }[] };
      console.log(`${pad}T ${j(props)} ${j(columns)}`);
      for (const r of rows) { console.log(`${pad} R ${j(r.props)}`); for (const c of r.cells) { console.log(`${pad}  C ${j(c.props)}`); show(c.content, pad + '    '); } }
    } else console.log(`${pad}${j(b)}`);
  }
};
show(d.body, '');
if (process.argv[3] === 's') console.log(Object.entries(d.styles).map(([id, s]) => `${id}: ${j({ ...s, name: undefined, priority: undefined, type: undefined })}`).join('\n'), j(d.lists), Object.values(d.listDefinitions).map((x) => x.levels.slice(0, 3).map(j).join('\n  ')).join('\n'), j(d.section), j(d.headers), j(d.comments), j(d.properties));
