// Names of characters, as one types them after a \ in LaTeX and in Word: \alpha, \int, \rightarrow. Where a character has
// several, the first is the one LaTeX is written with.
import { entryOf } from '../../entries.ts';

const NAMES = `
alpha α beta β gamma γ delta δ epsilon ϵ varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ varkappa ϰ lambda λ mu μ nu ν xi ξ omicron ο pi π varpi ϖ
rho ρ varrho ϱ sigma σ varsigma ς tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Upsilon Υ Phi Φ Psi Ψ
Omega Ω Alpha Α Beta Β Epsilon Ε Zeta Ζ Eta Η Iota Ι Kappa Κ Mu Μ Nu Ν Omicron Ο Rho Ρ Tau Τ Chi Χ digamma ϝ
nabla ∇ partial ∂ infty ∞ hbar ℏ hslash ℏ ell ℓ Re ℜ Im ℑ wp ℘ aleph ℵ beth ℶ gimel ℷ daleth ℸ eth ð emptyset ∅ varnothing ∅ forall ∀ exists ∃ nexists ∄ neg ¬
lnot ¬ top ⊤ bot ⊥ angle ∠ measuredangle ∡ sphericalangle ∢ triangle △ square □ blacksquare ■ diamondsuit ♢ heartsuit ♡ clubsuit ♣ spadesuit ♠ flat ♭ natural ♮ sharp ♯
prime ′ pprime ″ ppprime ‴ degree ° dagger † dag † ddagger ‡ ddag ‡ imath ı jmath ȷ inc ∆ mho ℧ complement ∁ backprime ‵ checkmark ✓ lozenge ◊ bigstar ★ S § P ¶
pm ± mp ∓ times × div ÷ cdot ⋅ ast ∗ star ⋆ circ ∘ bullet ∙ oplus ⊕ ominus ⊖ otimes ⊗ oslash ⊘ odot ⊙ cap ∩ cup ∪ uplus ⊎ sqcap ⊓ sqcup ⊔ wedge ∧ land ∧ vee ∨ lor ∨
setminus ∖ smallsetminus ∖ wr ≀ amalg ⨿ diamond ⋄ bigtriangleup △ bigtriangledown ▽ triangleleft ◁ triangleright ▷ ltimes ⋉ rtimes ⋊ bowtie ⋈ boxplus ⊞ boxminus ⊟
boxtimes ⊠ boxdot ⊡ dotplus ∔ barwedge ⊼ veebar ⊻ curlywedge ⋏ curlyvee ⋎ intercal ⊺ divideontimes ⋇ circledast ⊛ circledcirc ⊚ circleddash ⊝ Cap ⋒ Cup ⋓
le ≤ leq ≤ ge ≥ geq ≥ ne ≠ neq ≠ ll ≪ gg ≫ lll ⋘ ggg ⋙ equiv ≡ sim ∼ simeq ≃ approx ≈ approxeq ≊ cong ≅ doteq ≐ propto ∝ varpropto ∝ prec ≺ succ ≻ preceq ≼ succeq ≽
in ∈ ni ∋ owns ∋ notin ∉ subset ⊂ supset ⊃ subseteq ⊆ supseteq ⊇ subsetneq ⊊ supsetneq ⊋ nsubseteq ⊈ nsupseteq ⊉ sqsubseteq ⊑ sqsupseteq ⊒ sqsubset ⊏ sqsupset ⊐
Subset ⋐ Supset ⋑ mid ∣ nmid ∤ parallel ∥ nparallel ∦ perp ⊥ vdash ⊢ dashv ⊣ models ⊨ vDash ⊨ Vdash ⊩ nvdash ⊬ nvDash ⊭ asymp ≍ smile ⌣ frown ⌢ leqslant ⩽ geqslant ⩾
lesssim ≲ gtrsim ≳ lessgtr ≶ gtrless ≷ lesseqgtr ⋚ gtreqless ⋛ leqq ≦ geqq ≧ nless ≮ ngtr ≯ nleq ≰ ngeq ≱ lneqq ≨ gneqq ≩ triangleq ≜ circeq ≗ bumpeq ≏ Bumpeq ≎ risingdotseq ≓
fallingdotseq ≒ trianglelefteq ⊴ trianglerighteq ⊵ vartriangleleft ⊲ vartriangleright ⊳ therefore ∴ because ∵ coloneq ≔ defeq ≝ backsim ∽ eqcirc ≖ ncong ≇ nsim ≁ pitchfork ⋔ between ≬
leftarrow ← gets ← to → rightarrow → uparrow ↑ downarrow ↓ leftrightarrow ↔ updownarrow ↕ Leftarrow ⇐ Rightarrow ⇒ Uparrow ⇑ Downarrow ⇓ Leftrightarrow ⇔ Updownarrow ⇕
longleftarrow ⟵ longrightarrow ⟶ longleftrightarrow ⟷ Longleftarrow ⟸ Longrightarrow ⟹ Longleftrightarrow ⟺ implies ⟹ impliedby ⟸ iff ⟺ mapsto ↦ longmapsto ⟼ nearrow ↗ searrow ↘
swarrow ↙ nwarrow ↖ hookleftarrow ↩ hookrightarrow ↪ leftharpoonup ↼ leftharpoondown ↽ rightharpoonup ⇀ rightharpoondown ⇁ rightleftharpoons ⇌ leftrightharpoons ⇋
upharpoonleft ↿ upharpoonright ↾ downharpoonleft ⇃ downharpoonright ⇂ leftleftarrows ⇇ rightrightarrows ⇉ leftrightarrows ⇆ rightleftarrows ⇄ nleftarrow ↚ nrightarrow ↛
nLeftarrow ⇍ nRightarrow ⇏ nleftrightarrow ↮ nLeftrightarrow ⇎ rightsquigarrow ⇝ leftrightsquigarrow ↭ twoheadrightarrow ↠ twoheadleftarrow ↞ rightarrowtail ↣ leftarrowtail ↢
curvearrowleft ↶ curvearrowright ↷ circlearrowleft ↺ circlearrowright ↻ Lleftarrow ⇚ Rrightarrow ⇛ dashleftarrow ⇠ dashrightarrow ⇢ leadsto ⇝
sum ∑ prod ∏ coprod ∐ int ∫ iint ∬ iiint ∭ iiiint ⨌ oint ∮ oiint ∯ oiiint ∰ bigcap ⋂ bigcup ⋃ bigwedge ⋀ bigvee ⋁ bigoplus ⨁ bigotimes ⨂ bigodot ⨀ biguplus ⨄ bigsqcup ⨆ bigsqcap ⨅
ldots … dots … dotsc … dotso … cdots ⋯ dotsb ⋯ dotsm ⋯ dotsi ⋯ vdots ⋮ ddots ⋱ rddots ⋰ iddots ⋰ colon :
langle ⟨ rangle ⟩ lbrace { rbrace } lbrack [ rbrack ] lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ lvert | rvert | vert | lVert ‖ rVert ‖ Vert ‖ norm ‖ llbracket ⟦ rrbracket ⟧ lgroup ⟮ rgroup ⟯
bra ⟨ ket ⟩ Langle ⟪ Rangle ⟫ backslash \\ ulcorner ⌜ urcorner ⌝ llcorner ⌞ lrcorner ⌟ lmoustache ⎰ rmoustache ⎱
Bbbk 𝕜 doubleR ℝ doubleC ℂ doubleN ℕ doubleZ ℤ doubleQ ℚ dd ⅆ ee ⅇ ii ⅈ jj ⅉ DD ⅅ AA Å aa å ae æ AE Æ oe œ OE Œ o ø O Ø ss ß l ł L Ł pounds £ yen ¥ euro € cent ¢ copyright © circledR ®
`.trim().split(/\s+/);

let characters: ReadonlyMap<string, string> | undefined, names: ReadonlyMap<string, string> | undefined;

// The character with a name.
export function characterNamed(name: string): string | undefined {
  characters ??= new Map(Array.from({ length: NAMES.length / 2 }, (_, i) => [NAMES[2 * i]!, NAMES[2 * i + 1]!]));
  return characters.get(name);
}

export function nameOf(character: string): string | undefined {
  if (!names) {
    const map = new Map<string, string>();
    for (let i = 0; i < NAMES.length; i += 2) if (!map.has(NAMES[i + 1]!)) map.set(NAMES[i + 1]!, NAMES[i]!);
    names = map;
  }
  return names.get(character);
}

// Names of accents and lines, and the marks that stand for them.
export const ACCENTS: Readonly<Record<string, string>> = {
  hat: '\u0302', widehat: '\u0302', tilde: '\u0303', widetilde: '\u0303', bar: '\u0305', dot: '\u0307', ddot: '\u0308', dddot: '\u20db', ddddot: '\u20dc', check: '\u030c', acute: '\u0301',
  grave: '\u0300', breve: '\u0306', vec: '\u20d7', overrightarrow: '\u20d7', overleftarrow: '\u20d6', overleftrightarrow: '\u20e1', mathring: '\u030a', underbar: '\u0332',
};
export const accentName = (mark: string): string | undefined => Object.keys(ACCENTS).find((name) => entryOf(ACCENTS, name) === mark);
