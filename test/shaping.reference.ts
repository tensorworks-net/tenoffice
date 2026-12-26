// Whether we put the same glyphs in the same places as HarfBuzz, which browsers use: a few words of each script that has
// rules of its own, in the lab's font for it.
//
//   ./dev node test/shaping.reference.ts [part of a font's name]
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFonts } from '../src/core/fonts/files/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { root } from '../tools/lab-fonts.ts';

const WORDS: Readonly<Record<string, string>> = {
  'NotoSerifTibetan-Regular': 'བོད་སྐད་ཀྱི་ཡི་གེ ཨོཾ་མ་ཎི་པདྨེ་ཧཱུྃ། སངས་རྒྱས་ བཀྲ་ཤིས་བདེ་ལེགས། །འགྲོ་བ་མིའི་རིགས་རྒྱུད་ཡོངས་ལ་སྐྱེས་ཙམ་ཉིད་ནས་ཆེ་མཐོངས་དང༌། ༡༢༣ རྡོ་རྗེ ལྷ་ས ཛྙཱ་ན',
  'NotoSansJavanese-Regular': 'ꦧꦱꦗꦮ ꦲꦏ꧀ꦱꦫꦗꦮ ꦱꦼꦩꦸꦮꦏꦩꦤꦸꦁꦱ ꦥꦺꦴꦤꦺꦴꦫꦒ ꦏꦿꦩ ꦥꦿꦺꦴ ꦤꦾ ꦏꦺꦴꦤ꧀ꦠꦺꦴꦭ꧀ ꦥꦼꦂꦱꦠꦸꦮꦤ꧀ꦧꦁꦱ ꦭꦻ ꦔꦤ꧀ꦝꦺ ꦱꦽ ꧑꧒꧓',
  'NotoSansDevanagari-Regular': 'हिन्दी क्षत्रिय र्कि कृष्ण श्री विद्या', 'NotoSansBengali-Regular': 'বাংলা ক্ষ কো র্কি', 'NotoSansTamil-Regular': 'தமிழ் கொ ஸ்ரீ',
  'NotoSansMalayalam-Regular': 'മലയാളം ക്ര കോ', 'NotoSansSinhala-Regular': 'සිංහල ශ්‍රී කෝ', 'NotoSansKhmer-Regular': 'ភាសាខ្មែរ ក្រុង កោ', 'NotoSansMyanmar-Regular': 'မြန်မာ င်္ကေ ကြွ',
  'NotoSansThai-Regular': 'ภาษาไทย น้ำ ที่', 'NotoSansArabic-Regular': 'السلام عليكم لَّا',
};
const SCRIPT = `
import json, sys, uharfbuzz as hb
for path, text in json.load(sys.stdin):
    font = hb.Font(hb.Face(hb.Blob.from_file_path(path))); out = []
    for word in text.split(' '):
        buffer = hb.Buffer(); buffer.add_str(word); buffer.guess_segment_properties(); hb.shape(font, buffer)
        out.append([[i.codepoint, p.x_advance, p.x_offset, p.y_offset] for i, p in zip(buffer.glyph_infos, buffer.glyph_positions)])
    print(json.dumps(out))
`;
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }), [part = ''] = process.argv.slice(2);
const wanted = Object.entries(WORDS).flatMap(([name, text]) => {
  const file = files.find((file) => file.endsWith(`/${name}.ttf`));
  if (!file && name.includes(part)) console.log(`${name} is not in the lab`);
  return file && name.includes(part) ? [[join(root, file), text] as const] : [];
});
const answers = execFileSync(join(LAB, 'venv/bin/python'), ['-I', '-c', SCRIPT], { input: JSON.stringify(wanted), encoding: 'utf8' }).trim().split('\n');
for (const [i, [path, text]] of wanted.entries()) {
  const [font] = readFonts(readFileSync(path)), theirs = JSON.parse(answers[i]!) as number[][][], words = text.split(' '), wrong: string[] = [];
  words.forEach((word, k) => {
    const ours = font!.shape(word, { rtl: /\p{Script=Arabic}/u.test(word) }).map(({ glyph, advance, x, y }) => [glyph, advance, x, y].map(Math.round));
    if (JSON.stringify(ours) !== JSON.stringify(theirs[k])) wrong.push(`  ${word}\n    ours   ${ours.join(' | ')}\n    theirs ${theirs[k]!.join(' | ')}`);
  });
  console.log(`${path.split('/').at(-1)}: ${words.length - wrong.length} of ${words.length} words the same`);
  if (part || wrong.length < 4) console.log(wrong.join('\n'));
}
