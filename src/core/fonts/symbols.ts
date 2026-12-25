// Fonts of symbols put pictures where other fonts have letters: 'l' in Wingdings is a dot. Where such a font is missing,
// this says which Unicode character is meant, for another font to show. Files write the letters as they are or moved to
// the private use area (U+F020 to U+F0FF). Arrows and bullets that everybody uses go to characters that many fonts have, and
// so do the shafts of long arrows, which have to be as high as the heads: of another font they are not.
import { entryOf } from '../entries.ts';

// The characters for the codes from 0x21 on; '_' where there is none.
const SYMBOL = '!∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼_________________________________€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…|—↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪_〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭';
const WINGDINGS = '🖉✂✁👓🕭🕮🕯🕿✆🖂🖃📪📫📬📭📁📂📄🗏🗐🗄⌛🖮🖰🖲🖳🖴🖫🖬✇✍🖎✌👌👍👎☜☞☝☟🖐☺😐☹💣☠🏳🏱✈☼💧❄🕆✞🕈✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓🙰🙵●🔾■□🞐❑❒⬧⧫◆❖⬥⌧⮹⌘🏵🏶🙶🙷_⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿🙢🙠🙡🙣🙞🙜🙝🙟·•▪⚪🞆🞈◉◎🔿▪◻🟂✦★✶✴✹✵⯐⌖⟡⌑⯑✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛⮰⮱⮲⮳⮴⮵⮶⮷🙪🙫🙕🙔🙗🙖🙐🙑🙒🙓⌫⌦⮘➢⮙⮛⮈⮊⮉⮋←→↑↓🡬🡭🡯🡮⬅➔🡹🡻🡼🡽🡿🡾⇦⇨⇧⇩⬄⇳⬀⬁⬃⬂🢬🢭✗✔☒☑';
const WINGDINGS_2 = '🖊🖋🖌🖍✄✀🕾🕽🗅🗆🗇🗈🗉🗊🗋🗌🗍📋🗑🗔🖵🖶🖷🖸🖭🖯🖱🖒🖓🖘🖙🖚🖛👈👉🖜🖝🖞🖟🖠🖡👆👇🖢🖣🖑🗴✓🗵☑☒☒⮾⮿⦸⦸🙱🙴🙲🙳‽🙹🙺🙻🙦🙤🙥🙧🙚🙘🙙🙛⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿_☉🌕☽☾⸿✝🕇🕜🕝🕞🕟🕠🕡🕢🕣🕤🕥🕦🕧🙨🙩•●⚫⬤🞅🞆🞇🞈🞊⦿◾■◼⬛⬜🞑🞒🞓🞔▣🞕🞖🞗⬩⬥◆◇🞚◈🞛🞜🞝⬪⬧⧫◊🞠◖◗⯊⯋◼⬥⬟⯂⬣⬢⯃⯄🞡🞢🞣🞤🞥🞦🞧🞨🞩🞪🞫🞬🞭🞮🞯🞰🞱🞲🞳🞴🞵🞶🞷🞸🞹🞺🞻🞼🞽🞾🞿🟀🟂🟄✦🟉★✶🟋✷🟏🟒✹🟃🟇✯🟍🟔⯌⯍※⁂';
const WINGDINGS_3 = '⭠⭢⭡⭣⭦⭧⭩⭨⭰⭲⭱⭳⭶⭸⭻⭽⭤⭥⭪⭬⭫⭭⭍⮠⮡⮢⮣⮤⮥⮦⮧⮐⮑⮒⮓⮀⮃⭾⭿⮄⮆⮅⮇⮏⮍⮎⮌⭮⭯⎋⌤⌃⌥⎵⍽⇪⮸🢠🢡🢢🢣🢤🢥🢦🢧🢨🢩🢪🢫←→↑↓↖↗↙↘🡘🡙▲▼△▽◄►◁▷◣◢◤◥🞀🞂🞁_🞃▲▼◀▶⮜⮞⮝⮟🠐🠒🠑🠓🠔🠖🠕🠗🠘🠚🠙🠛🠜🠞🠝🠟🠀🠂🠁🠃🠄🠆🠅🠇🠈🠊🠉🠋🠠🠢🠤🠦🠨🠪🠬🢜🢝🢞🢟🠮🠰🠲🠴🠶🠸🠺🠹🠻🢘🢚🢙🢛🠼🠾🠽🠿🡀🡂🡁🡃🡄🡆🡅🡇⮨⮩⮪⮫⮬⮭⮮⮯🡠🡢🡡🡣🡤🡥🡧🡦🡰🡲🡱🡳🡴🡵🡷🡶🢀🢂🢁🢃🢄🢅🢇🢆🢐🢒🢑🢓🢔🢖🢕🢗';
const WEBDINGS = '🕷🕸🕲🕶🏆🎖🖇🗨🗩🗰🗱🌶🎗🙾🙼🗕🗖🗗⏴⏵⏶⏷⏪⏩⏮⏭⏸⏹⏺🗚🗳🛠🏗🏘🏙🏚🏜🏭🏛🏠🏖🏝🛣🔍🏔👁👂🏞🏕🛤🏟🛳🕬🕫🕨🔈🎔🎕🗬🙽🗭🗪🗫⮔✔🚲□🛡📦🛱■🚑🛈🛩🛰🟈🕴⚫🛥🚔🗘🗙❓🛲🚇🚍⛳🛇⊖🚭🗮|🗯🗲_🚹🚺🛉🛊🚼👽🏋⛷🏂🏌🏊🏄🏍🏎🚘🗠🛢💰🏷💳👪🗡🗢🗣✯🖄🖅🖃🖆🖹🖺🖻🕵🕰🖽🖾📋🗒🗓📖📚🗞🗟🗃🗂🖼🎭🎜🎘🎙🎧💿🎞📷🎟🎬📽📹📾📻🎚🎛📺💻🖥🖦🖧🕹🎮🕻🕼📟🖁🖀🖨🖩🖿🖪🗜🔒🔓🗝📥📤🕳🌣🌤🌥🌦☁🌧🌨🌩🌪🌬🌫🌜🌡🛋🛏🍽🍸🛎🛍Ⓟ♿🛆🖈🎓🗤🗥🗦🗧🛪🐿🐦🐟🐕🐈🙬🙮🙭🙯🗺🌍🌏🌎🕊';
const DINGBATS = '✁✂✃✄☎✆✇✈✉☛☞✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✦✧★✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❄❅❆❇❈❉❊❋●❍■❏❐❑❒▲▼◆❖◗❘❙❚❛❜❝❞_❨❩❪❫❬❭❮❯❰❱❲❳❴❵___________________❡❢❣❤❥❦❧♣♦♥♠①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿➀➁➂➃➄➅➆➇➈➉➊➋➌➍➎➏➐➑➒➓➔→↔↕➘➙➚➛➜➝➞➟➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯_➱➲➳➴➵➶➷➸➹➺➻➼➽➾';

const TABLES: Readonly<Record<string, string>> = {
  symbol: SYMBOL, symbolmt: SYMBOL, 'symbol mt': SYMBOL, 'mt symbol': SYMBOL, mathematica1: SYMBOL, mathematica1mono: SYMBOL, wingdings: WINGDINGS, 'wingdings 2': WINGDINGS_2,
  'wingdings 3': WINGDINGS_3, webdings: WEBDINGS,
  'zapf dingbats': DINGBATS, zapfdingbats: DINGBATS, 'itc zapf dingbats': DINGBATS, 'monotype sorts': DINGBATS,
};
// Mathematica's other fonts have the same brackets in several sizes.
const BRACKETS = { H: '(', L: ')', '@': '[', D: ']', 8: '{', '<': '}', '\x90': '/' };
// Fonts of which few characters are in use: Marlett, the parts of old windows, and those of the equation editors.
const FEW: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  marlett: { a: '✓', b: '✓', e: '☐', h: '●', i: '●', n: '●', r: '✕', 0: '🗕', 1: '🗖', 2: '🗗', 3: '◀', 4: '▶', 5: '▲', 6: '▼', 8: '▶', t: '▲',
    u: '▼', w: '◀' },
  'mt extra': {
    $: 'ˆ', '%': '˜', '&': '˙', ':': '∼', ';': '≃', Ñ: '∮', '(': '⌢', ')': '⌣', '<': '⊲', '>': '⊳', C: '∐', D: 'ƛ', I: '⋂', K: '…', L: '⋯', M: '⋮', N: '⋰', O: '⋱', Q: '∵',
    U: '⋃',
    a: '↦', b: '↕', c: '⇕', f: '≻', h: 'ℏ', l: 'ℓ', m: '∓', o: '∘', p: '≺', r: '→', s: '←', t: '↔', v: '⇀', w: '↼',
    '{': '⏟', '}': '⏞', '¡': 'ℝ', '¢': 'ℤ', '£': 'ℂ', '¤': 'ℚ', '¥': 'ℕ',
  },
  // Each bracket in five sizes, an integral, and the pieces of tall brackets.
  fences: Object.fromEntries(Array.from('((((())))){{{{{}}}}}∫⎡⎢⎣⎤⎥⎦', (sign, i) => ['abcdefghijklmnopqrstzLMNOPQ'[i], sign])),
  ...Object.fromEntries([2, 3, 4, 5, 6, 7].flatMap((i) => [[`mathematica${i}`, BRACKETS], [`mathematica${i}mono`, BRACKETS]])),
};

// What Windows' Latin character set has at 0x80 to 0x9F, for text that was read as if it were letters.
const WINDOWS = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

const unpacked = new Map<string, readonly string[]>();
function tableOf(family: string): readonly string[] | undefined {
  const name = family.toLowerCase(), text = entryOf(TABLES, name);
  if (!text) return undefined;
  let table = unpacked.get(name);
  if (!table) unpacked.set(name, (table = [...text]));
  return table;
}

export const isSymbolFont = (family: string): boolean => {
  const name = family.toLowerCase();
  return Object.hasOwn(TABLES, name) || Object.hasOwn(FEW, name);
};

// The character that a symbol font shows for one, or the same one if that is not known.
export function symbolFor(family: string, char: string): string {
  let code = char.charCodeAt(0);
  if (code >= 0xf000 && code <= 0xf0ff) code -= 0xf000;
  else if (code > 0xff) {
    const place = WINDOWS.indexOf(char);
    if (place < 0) return char;
    code = 0x80 + place;
  }
  if (code <= 0x20) return ' ';
  const few = entryOf(FEW, family.toLowerCase());
  if (few) return entryOf(few, String.fromCharCode(code)) ?? char;
  const symbol = tableOf(family)?.[code - 0x21];
  return symbol && (symbol !== '_' || code === 0x5f) ? symbol : char;
}

export const symbolText = (family: string, text: string): string => Array.from(text, (char) => symbolFor(family, char)).join('');
