import { docx, letters, para, run } from '../libreoffice.ts';
const rf = (f: string) => `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`;
const sz = (n: number) => `<w:sz w:val="${n * 2}"/><w:szCs w:val="${n * 2}"/>`;
const sp = '<w:spacing w:before="0" w:after="0"/>';
const fams = ['Noto Serif CJK JP', 'Noto Sans CJK KR', 'IPAMincho', 'IPAGothic', 'Noto Sans CJK SC', 'Noto Serif CJK TC', 'Liberation Serif'];
const body = fams.map((f, i) => para(run('Ag', rf(f) + sz(100)) , (i ? '<w:pageBreakBefore/>' : '') + sp + `<w:rPr>${rf(f)}${sz(100)}</w:rPr>`) + para(run('日g', rf(f) + sz(100)), sp + `<w:rPr>${rf(f)}${sz(100)}</w:rPr>`) + para(run('日x', rf(f) + sz(100)), sp + `<w:rPr>${rf(f)}${sz(100)}</w:rPr>`)).join('');
const auto = (v: string) => para(run('日本ab日', rf('Noto Serif CJK JP') + sz(50)), `<w:pageBreakBefore/><w:kinsoku/>${v}${sp}`);
const all = letters(docx(body + auto('') + auto('<w:autoSpaceDE w:val="0"/>') + auto('<w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/>') + auto('<w:autoSpaceDN w:val="0"/>')));
for (const l of all) console.log(l.page, l.text, l.letters.map((x) => `${(x.x - 72).toFixed(2)},${(x.y - 72).toFixed(2)}`).join(' '));
