// The characters that have names in HTML, all of the standard's (§13.5). Generated from the table in Python's
// html.entities; a name and its characters in turn.

// These are understood without a semicolon after them, too.
const OLD =
  'Aacute Á aacute á Acirc Â acirc â acute ´ AElig Æ aelig æ Agrave À agrave à AMP & amp & Aring Å aring å Atilde Ã atilde ã ' +
  'Auml Ä auml ä brvbar ¦ Ccedil Ç ccedil ç cedil ¸ cent ¢ COPY © copy © curren ¤ deg ° divide ÷ Eacute É eacute é Ecirc Ê ' +
  'ecirc ê Egrave È egrave è ETH Ð eth ð Euml Ë euml ë frac12 ½ frac14 ¼ frac34 ¾ GT > gt > Iacute Í iacute í Icirc Î ' +
  'icirc î iexcl ¡ Igrave Ì igrave ì iquest ¿ Iuml Ï iuml ï laquo « LT < lt < macr ¯ micro µ middot · nbsp \u00a0 not ¬ ' +
  'Ntilde Ñ ntilde ñ Oacute Ó oacute ó Ocirc Ô ocirc ô Ograve Ò ograve ò ordf ª ordm º Oslash Ø oslash ø Otilde Õ otilde õ ' +
  'Ouml Ö ouml ö para ¶ plusmn ± pound £ QUOT " quot " raquo » REG ® reg ® sect § shy \u00ad sup1 ¹ sup2 ² sup3 ³ szlig ß ' +
  'THORN Þ thorn þ times × Uacute Ú uacute ú Ucirc Û ucirc û Ugrave Ù ugrave ù uml ¨ Uuml Ü uuml ü Yacute Ý yacute ý yen ¥ ' +
  'yuml ÿ';

const NEW =
  'Abreve Ă abreve ă ac ∾ acd ∿ acE ∾\u0333 Acy А acy а af \u2061 Afr \u{1d504} afr \u{1d51e} alefsym ℵ aleph ℵ Alpha Α ' +
  'alpha α Amacr Ā amacr ā amalg ⨿ And ⩓ and ∧ andand ⩕ andd ⩜ andslope ⩘ andv ⩚ ang ∠ ange ⦤ angle ∠ angmsd ∡ angmsdaa ⦨ ' +
  'angmsdab ⦩ angmsdac ⦪ angmsdad ⦫ angmsdae ⦬ angmsdaf ⦭ angmsdag ⦮ angmsdah ⦯ angrt ∟ angrtvb ⊾ angrtvbd ⦝ angsph ∢ ' +
  'angst Å angzarr ⍼ Aogon Ą aogon ą Aopf \u{1d538} aopf \u{1d552} ap ≈ apacir ⩯ apE ⩰ ape ≊ apid ≋ apos \' ' +
  'ApplyFunction \u2061 approx ≈ approxeq ≊ Ascr \u{1d49c} ascr \u{1d4b6} Assign ≔ ast * asymp ≈ asympeq ≍ awconint ∳ ' +
  'awint ⨑ backcong ≌ backepsilon ϶ backprime ‵ backsim ∽ backsimeq ⋍ Backslash ∖ Barv ⫧ barvee ⊽ Barwed ⌆ barwed ⌅ ' +
  'barwedge ⌅ bbrk ⎵ bbrktbrk ⎶ bcong ≌ Bcy Б bcy б bdquo „ becaus ∵ Because ∵ because ∵ bemptyv ⦰ bepsi ϶ bernou ℬ ' +
  'Bernoullis ℬ Beta Β beta β beth ℶ between ≬ Bfr \u{1d505} bfr \u{1d51f} bigcap ⋂ bigcirc ◯ bigcup ⋃ bigodot ⨀ bigoplus ⨁ ' +
  'bigotimes ⨂ bigsqcup ⨆ bigstar ★ bigtriangledown ▽ bigtriangleup △ biguplus ⨄ bigvee ⋁ bigwedge ⋀ bkarow ⤍ blacklozenge ⧫ ' +
  'blacksquare ▪ blacktriangle ▴ blacktriangledown ▾ blacktriangleleft ◂ blacktriangleright ▸ blank ␣ blk12 ▒ blk14 ░ ' +
  'blk34 ▓ block █ bne =\u20e5 bnequiv ≡\u20e5 bNot ⫭ bnot ⌐ Bopf \u{1d539} bopf \u{1d553} bot ⊥ bottom ⊥ bowtie ⋈ boxbox ⧉ ' +
  'boxDL ╗ boxDl ╖ boxdL ╕ boxdl ┐ boxDR ╔ boxDr ╓ boxdR ╒ boxdr ┌ boxH ═ boxh ─ boxHD ╦ boxHd ╤ boxhD ╥ boxhd ┬ boxHU ╩ ' +
  'boxHu ╧ boxhU ╨ boxhu ┴ boxminus ⊟ boxplus ⊞ boxtimes ⊠ boxUL ╝ boxUl ╜ boxuL ╛ boxul ┘ boxUR ╚ boxUr ╙ boxuR ╘ boxur └ ' +
  'boxV ║ boxv │ boxVH ╬ boxVh ╫ boxvH ╪ boxvh ┼ boxVL ╣ boxVl ╢ boxvL ╡ boxvl ┤ boxVR ╠ boxVr ╟ boxvR ╞ boxvr ├ bprime ‵ ' +
  'Breve ˘ breve ˘ Bscr ℬ bscr \u{1d4b7} bsemi ⁏ bsim ∽ bsime ⋍ bsol \\ bsolb ⧅ bsolhsub ⟈ bull • bullet • bump ≎ bumpE ⪮ ' +
  'bumpe ≏ Bumpeq ≎ bumpeq ≏ Cacute Ć cacute ć Cap ⋒ cap ∩ capand ⩄ capbrcup ⩉ capcap ⩋ capcup ⩇ capdot ⩀ ' +
  'CapitalDifferentialD ⅅ caps ∩\ufe00 caret ⁁ caron ˇ Cayleys ℭ ccaps ⩍ Ccaron Č ccaron č Ccirc Ĉ ccirc ĉ Cconint ∰ ccups ⩌ ' +
  'ccupssm ⩐ Cdot Ċ cdot ċ Cedilla ¸ cemptyv ⦲ CenterDot · centerdot · Cfr ℭ cfr \u{1d520} CHcy Ч chcy ч check ✓ checkmark ✓ ' +
  'Chi Χ chi χ cir ○ circ ˆ circeq ≗ circlearrowleft ↺ circlearrowright ↻ circledast ⊛ circledcirc ⊚ circleddash ⊝ ' +
  'CircleDot ⊙ circledR ® circledS Ⓢ CircleMinus ⊖ CirclePlus ⊕ CircleTimes ⊗ cirE ⧃ cire ≗ cirfnint ⨐ cirmid ⫯ cirscir ⧂ ' +
  'ClockwiseContourIntegral ∲ CloseCurlyDoubleQuote ” CloseCurlyQuote ’ clubs ♣ clubsuit ♣ Colon ∷ colon : Colone ⩴ colone ≔ ' +
  'coloneq ≔ comma , commat @ comp ∁ compfn ∘ complement ∁ complexes ℂ cong ≅ congdot ⩭ Congruent ≡ Conint ∯ conint ∮ ' +
  'ContourIntegral ∮ Copf ℂ copf \u{1d554} coprod ∐ Coproduct ∐ copysr ℗ CounterClockwiseContourIntegral ∳ crarr ↵ Cross ⨯ ' +
  'cross ✗ Cscr \u{1d49e} cscr \u{1d4b8} csub ⫏ csube ⫑ csup ⫐ csupe ⫒ ctdot ⋯ cudarrl ⤸ cudarrr ⤵ cuepr ⋞ cuesc ⋟ cularr ↶ ' +
  'cularrp ⤽ Cup ⋓ cup ∪ cupbrcap ⩈ CupCap ≍ cupcap ⩆ cupcup ⩊ cupdot ⊍ cupor ⩅ cups ∪\ufe00 curarr ↷ curarrm ⤼ ' +
  'curlyeqprec ⋞ curlyeqsucc ⋟ curlyvee ⋎ curlywedge ⋏ curvearrowleft ↶ curvearrowright ↷ cuvee ⋎ cuwed ⋏ cwconint ∲ cwint ∱ ' +
  'cylcty ⌭ Dagger ‡ dagger † daleth ℸ Darr ↡ dArr ⇓ darr ↓ dash ‐ Dashv ⫤ dashv ⊣ dbkarow ⤏ dblac ˝ Dcaron Ď dcaron ď Dcy Д ' +
  'dcy д DD ⅅ dd ⅆ ddagger ‡ ddarr ⇊ DDotrahd ⤑ ddotseq ⩷ Del ∇ Delta Δ delta δ demptyv ⦱ dfisht ⥿ Dfr \u{1d507} ' +
  'dfr \u{1d521} dHar ⥥ dharl ⇃ dharr ⇂ DiacriticalAcute ´ DiacriticalDot ˙ DiacriticalDoubleAcute ˝ DiacriticalGrave ` ' +
  'DiacriticalTilde ˜ diam ⋄ Diamond ⋄ diamond ⋄ diamondsuit ♦ diams ♦ die ¨ DifferentialD ⅆ digamma ϝ disin ⋲ div ÷ ' +
  'divideontimes ⋇ divonx ⋇ DJcy Ђ djcy ђ dlcorn ⌞ dlcrop ⌍ dollar $ Dopf \u{1d53b} dopf \u{1d555} Dot ¨ dot ˙ DotDot \u20dc ' +
  'doteq ≐ doteqdot ≑ DotEqual ≐ dotminus ∸ dotplus ∔ dotsquare ⊡ doublebarwedge ⌆ DoubleContourIntegral ∯ DoubleDot ¨ ' +
  'DoubleDownArrow ⇓ DoubleLeftArrow ⇐ DoubleLeftRightArrow ⇔ DoubleLeftTee ⫤ DoubleLongLeftArrow ⟸ ' +
  'DoubleLongLeftRightArrow ⟺ DoubleLongRightArrow ⟹ DoubleRightArrow ⇒ DoubleRightTee ⊨ DoubleUpArrow ⇑ DoubleUpDownArrow ⇕ ' +
  'DoubleVerticalBar ∥ DownArrow ↓ Downarrow ⇓ downarrow ↓ DownArrowBar ⤓ DownArrowUpArrow ⇵ DownBreve \u0311 ' +
  'downdownarrows ⇊ downharpoonleft ⇃ downharpoonright ⇂ DownLeftRightVector ⥐ DownLeftTeeVector ⥞ DownLeftVector ↽ ' +
  'DownLeftVectorBar ⥖ DownRightTeeVector ⥟ DownRightVector ⇁ DownRightVectorBar ⥗ DownTee ⊤ DownTeeArrow ↧ drbkarow ⤐ ' +
  'drcorn ⌟ drcrop ⌌ Dscr \u{1d49f} dscr \u{1d4b9} DScy Ѕ dscy ѕ dsol ⧶ Dstrok Đ dstrok đ dtdot ⋱ dtri ▿ dtrif ▾ duarr ⇵ ' +
  'duhar ⥯ dwangle ⦦ DZcy Џ dzcy џ dzigrarr ⟿ easter ⩮ Ecaron Ě ecaron ě ecir ≖ ecolon ≕ Ecy Э ecy э eDDot ⩷ Edot Ė eDot ≑ ' +
  'edot ė ee ⅇ efDot ≒ Efr \u{1d508} efr \u{1d522} eg ⪚ egs ⪖ egsdot ⪘ el ⪙ Element ∈ elinters ⏧ ell ℓ els ⪕ elsdot ⪗ ' +
  'Emacr Ē emacr ē empty ∅ emptyset ∅ EmptySmallSquare ◻ emptyv ∅ EmptyVerySmallSquare ▫ emsp \u2003 emsp13 \u2004 ' +
  'emsp14 \u2005 ENG Ŋ eng ŋ ensp \u2002 Eogon Ę eogon ę Eopf \u{1d53c} eopf \u{1d556} epar ⋕ eparsl ⧣ eplus ⩱ epsi ε ' +
  'Epsilon Ε epsilon ε epsiv ϵ eqcirc ≖ eqcolon ≕ eqsim ≂ eqslantgtr ⪖ eqslantless ⪕ Equal ⩵ equals = EqualTilde ≂ equest ≟ ' +
  'Equilibrium ⇌ equiv ≡ equivDD ⩸ eqvparsl ⧥ erarr ⥱ erDot ≓ Escr ℰ escr ℯ esdot ≐ Esim ⩳ esim ≂ Eta Η eta η euro € excl ! ' +
  'exist ∃ Exists ∃ expectation ℰ ExponentialE ⅇ exponentiale ⅇ fallingdotseq ≒ Fcy Ф fcy ф female ♀ ffilig ﬃ fflig ﬀ ' +
  'ffllig ﬄ Ffr \u{1d509} ffr \u{1d523} filig ﬁ FilledSmallSquare ◼ FilledVerySmallSquare ▪ fjlig fj flat ♭ fllig ﬂ fltns ▱ ' +
  'fnof ƒ Fopf \u{1d53d} fopf \u{1d557} ForAll ∀ forall ∀ fork ⋔ forkv ⫙ Fouriertrf ℱ fpartint ⨍ frac13 ⅓ frac15 ⅕ frac16 ⅙ ' +
  'frac18 ⅛ frac23 ⅔ frac25 ⅖ frac35 ⅗ frac38 ⅜ frac45 ⅘ frac56 ⅚ frac58 ⅝ frac78 ⅞ frasl ⁄ frown ⌢ Fscr ℱ fscr \u{1d4bb} ' +
  'gacute ǵ Gamma Γ gamma γ Gammad Ϝ gammad ϝ gap ⪆ Gbreve Ğ gbreve ğ Gcedil Ģ Gcirc Ĝ gcirc ĝ Gcy Г gcy г Gdot Ġ gdot ġ ' +
  'gE ≧ ge ≥ gEl ⪌ gel ⋛ geq ≥ geqq ≧ geqslant ⩾ ges ⩾ gescc ⪩ gesdot ⪀ gesdoto ⪂ gesdotol ⪄ gesl ⋛\ufe00 gesles ⪔ ' +
  'Gfr \u{1d50a} gfr \u{1d524} Gg ⋙ gg ≫ ggg ⋙ gimel ℷ GJcy Ѓ gjcy ѓ gl ≷ gla ⪥ glE ⪒ glj ⪤ gnap ⪊ gnapprox ⪊ gnE ≩ gne ⪈ ' +
  'gneq ⪈ gneqq ≩ gnsim ⋧ Gopf \u{1d53e} gopf \u{1d558} grave ` GreaterEqual ≥ GreaterEqualLess ⋛ GreaterFullEqual ≧ ' +
  'GreaterGreater ⪢ GreaterLess ≷ GreaterSlantEqual ⩾ GreaterTilde ≳ Gscr \u{1d4a2} gscr ℊ gsim ≳ gsime ⪎ gsiml ⪐ Gt ≫ ' +
  'gtcc ⪧ gtcir ⩺ gtdot ⋗ gtlPar ⦕ gtquest ⩼ gtrapprox ⪆ gtrarr ⥸ gtrdot ⋗ gtreqless ⋛ gtreqqless ⪌ gtrless ≷ gtrsim ≳ ' +
  'gvertneqq ≩\ufe00 gvnE ≩\ufe00 Hacek ˇ hairsp \u200a half ½ hamilt ℋ HARDcy Ъ hardcy ъ hArr ⇔ harr ↔ harrcir ⥈ harrw ↭ ' +
  'Hat ^ hbar ℏ Hcirc Ĥ hcirc ĥ hearts ♥ heartsuit ♥ hellip … hercon ⊹ Hfr ℌ hfr \u{1d525} HilbertSpace ℋ hksearow ⤥ ' +
  'hkswarow ⤦ hoarr ⇿ homtht ∻ hookleftarrow ↩ hookrightarrow ↪ Hopf ℍ hopf \u{1d559} horbar ― HorizontalLine ─ Hscr ℋ ' +
  'hscr \u{1d4bd} hslash ℏ Hstrok Ħ hstrok ħ HumpDownHump ≎ HumpEqual ≏ hybull ⁃ hyphen ‐ ic \u2063 Icy И icy и Idot İ ' +
  'IEcy Е iecy е iff ⇔ Ifr ℑ ifr \u{1d526} ii ⅈ iiiint ⨌ iiint ∭ iinfin ⧜ iiota ℩ IJlig Ĳ ijlig ĳ Im ℑ Imacr Ī imacr ī ' +
  'image ℑ ImaginaryI ⅈ imagline ℐ imagpart ℑ imath ı imof ⊷ imped Ƶ Implies ⇒ in ∈ incare ℅ infin ∞ infintie ⧝ inodot ı ' +
  'Int ∬ int ∫ intcal ⊺ integers ℤ Integral ∫ intercal ⊺ Intersection ⋂ intlarhk ⨗ intprod ⨼ InvisibleComma \u2063 ' +
  'InvisibleTimes \u2062 IOcy Ё iocy ё Iogon Į iogon į Iopf \u{1d540} iopf \u{1d55a} Iota Ι iota ι iprod ⨼ Iscr ℐ ' +
  'iscr \u{1d4be} isin ∈ isindot ⋵ isinE ⋹ isins ⋴ isinsv ⋳ isinv ∈ it \u2062 Itilde Ĩ itilde ĩ Iukcy І iukcy і Jcirc Ĵ ' +
  'jcirc ĵ Jcy Й jcy й Jfr \u{1d50d} jfr \u{1d527} jmath ȷ Jopf \u{1d541} jopf \u{1d55b} Jscr \u{1d4a5} jscr \u{1d4bf} ' +
  'Jsercy Ј jsercy ј Jukcy Є jukcy є Kappa Κ kappa κ kappav ϰ Kcedil Ķ kcedil ķ Kcy К kcy к Kfr \u{1d50e} kfr \u{1d528} ' +
  'kgreen ĸ KHcy Х khcy х KJcy Ќ kjcy ќ Kopf \u{1d542} kopf \u{1d55c} Kscr \u{1d4a6} kscr \u{1d4c0} lAarr ⇚ Lacute Ĺ ' +
  'lacute ĺ laemptyv ⦴ lagran ℒ Lambda Λ lambda λ Lang ⟪ lang ⟨ langd ⦑ langle ⟨ lap ⪅ Laplacetrf ℒ Larr ↞ lArr ⇐ larr ← ' +
  'larrb ⇤ larrbfs ⤟ larrfs ⤝ larrhk ↩ larrlp ↫ larrpl ⤹ larrsim ⥳ larrtl ↢ lat ⪫ lAtail ⤛ latail ⤙ late ⪭ lates ⪭\ufe00 ' +
  'lBarr ⤎ lbarr ⤌ lbbrk ❲ lbrace { lbrack [ lbrke ⦋ lbrksld ⦏ lbrkslu ⦍ Lcaron Ľ lcaron ľ Lcedil Ļ lcedil ļ lceil ⌈ lcub { ' +
  'Lcy Л lcy л ldca ⤶ ldquo “ ldquor „ ldrdhar ⥧ ldrushar ⥋ ldsh ↲ lE ≦ le ≤ LeftAngleBracket ⟨ LeftArrow ← Leftarrow ⇐ ' +
  'leftarrow ← LeftArrowBar ⇤ LeftArrowRightArrow ⇆ leftarrowtail ↢ LeftCeiling ⌈ LeftDoubleBracket ⟦ LeftDownTeeVector ⥡ ' +
  'LeftDownVector ⇃ LeftDownVectorBar ⥙ LeftFloor ⌊ leftharpoondown ↽ leftharpoonup ↼ leftleftarrows ⇇ LeftRightArrow ↔ ' +
  'Leftrightarrow ⇔ leftrightarrow ↔ leftrightarrows ⇆ leftrightharpoons ⇋ leftrightsquigarrow ↭ LeftRightVector ⥎ LeftTee ⊣ ' +
  'LeftTeeArrow ↤ LeftTeeVector ⥚ leftthreetimes ⋋ LeftTriangle ⊲ LeftTriangleBar ⧏ LeftTriangleEqual ⊴ LeftUpDownVector ⥑ ' +
  'LeftUpTeeVector ⥠ LeftUpVector ↿ LeftUpVectorBar ⥘ LeftVector ↼ LeftVectorBar ⥒ lEg ⪋ leg ⋚ leq ≤ leqq ≦ leqslant ⩽ les ⩽ ' +
  'lescc ⪨ lesdot ⩿ lesdoto ⪁ lesdotor ⪃ lesg ⋚\ufe00 lesges ⪓ lessapprox ⪅ lessdot ⋖ lesseqgtr ⋚ lesseqqgtr ⪋ ' +
  'LessEqualGreater ⋚ LessFullEqual ≦ LessGreater ≶ lessgtr ≶ LessLess ⪡ lesssim ≲ LessSlantEqual ⩽ LessTilde ≲ lfisht ⥼ ' +
  'lfloor ⌊ Lfr \u{1d50f} lfr \u{1d529} lg ≶ lgE ⪑ lHar ⥢ lhard ↽ lharu ↼ lharul ⥪ lhblk ▄ LJcy Љ ljcy љ Ll ⋘ ll ≪ llarr ⇇ ' +
  'llcorner ⌞ Lleftarrow ⇚ llhard ⥫ lltri ◺ Lmidot Ŀ lmidot ŀ lmoust ⎰ lmoustache ⎰ lnap ⪉ lnapprox ⪉ lnE ≨ lne ⪇ lneq ⪇ ' +
  'lneqq ≨ lnsim ⋦ loang ⟬ loarr ⇽ lobrk ⟦ LongLeftArrow ⟵ Longleftarrow ⟸ longleftarrow ⟵ LongLeftRightArrow ⟷ ' +
  'Longleftrightarrow ⟺ longleftrightarrow ⟷ longmapsto ⟼ LongRightArrow ⟶ Longrightarrow ⟹ longrightarrow ⟶ looparrowleft ↫ ' +
  'looparrowright ↬ lopar ⦅ Lopf \u{1d543} lopf \u{1d55d} loplus ⨭ lotimes ⨴ lowast ∗ lowbar _ LowerLeftArrow ↙ ' +
  'LowerRightArrow ↘ loz ◊ lozenge ◊ lozf ⧫ lpar ( lparlt ⦓ lrarr ⇆ lrcorner ⌟ lrhar ⇋ lrhard ⥭ lrm \u200e lrtri ⊿ lsaquo ‹ ' +
  'Lscr ℒ lscr \u{1d4c1} Lsh ↰ lsh ↰ lsim ≲ lsime ⪍ lsimg ⪏ lsqb [ lsquo ‘ lsquor ‚ Lstrok Ł lstrok ł Lt ≪ ltcc ⪦ ltcir ⩹ ' +
  'ltdot ⋖ lthree ⋋ ltimes ⋉ ltlarr ⥶ ltquest ⩻ ltri ◃ ltrie ⊴ ltrif ◂ ltrPar ⦖ lurdshar ⥊ luruhar ⥦ lvertneqq ≨\ufe00 ' +
  'lvnE ≨\ufe00 male ♂ malt ✠ maltese ✠ Map ⤅ map ↦ mapsto ↦ mapstodown ↧ mapstoleft ↤ mapstoup ↥ marker ▮ mcomma ⨩ Mcy М ' +
  'mcy м mdash — mDDot ∺ measuredangle ∡ MediumSpace \u205f Mellintrf ℳ Mfr \u{1d510} mfr \u{1d52a} mho ℧ mid ∣ midast * ' +
  'midcir ⫰ minus − minusb ⊟ minusd ∸ minusdu ⨪ MinusPlus ∓ mlcp ⫛ mldr … mnplus ∓ models ⊧ Mopf \u{1d544} mopf \u{1d55e} ' +
  'mp ∓ Mscr ℳ mscr \u{1d4c2} mstpos ∾ Mu Μ mu μ multimap ⊸ mumap ⊸ nabla ∇ Nacute Ń nacute ń nang ∠\u20d2 nap ≉ ' +
  'napE ⩰\u0338 napid ≋\u0338 napos ŉ napprox ≉ natur ♮ natural ♮ naturals ℕ nbump ≎\u0338 nbumpe ≏\u0338 ncap ⩃ Ncaron Ň ' +
  'ncaron ň Ncedil Ņ ncedil ņ ncong ≇ ncongdot ⩭\u0338 ncup ⩂ Ncy Н ncy н ndash – ne ≠ nearhk ⤤ neArr ⇗ nearr ↗ nearrow ↗ ' +
  'nedot ≐\u0338 NegativeMediumSpace \u200b NegativeThickSpace \u200b NegativeThinSpace \u200b NegativeVeryThinSpace \u200b ' +
  'nequiv ≢ nesear ⤨ nesim ≂\u0338 NestedGreaterGreater ≫ NestedLessLess ≪ NewLine \n nexist ∄ nexists ∄ Nfr \u{1d511} ' +
  'nfr \u{1d52b} ngE ≧\u0338 nge ≱ ngeq ≱ ngeqq ≧\u0338 ngeqslant ⩾\u0338 nges ⩾\u0338 nGg ⋙\u0338 ngsim ≵ nGt ≫\u20d2 ngt ≯ ' +
  'ngtr ≯ nGtv ≫\u0338 nhArr ⇎ nharr ↮ nhpar ⫲ ni ∋ nis ⋼ nisd ⋺ niv ∋ NJcy Њ njcy њ nlArr ⇍ nlarr ↚ nldr ‥ nlE ≦\u0338 ' +
  'nle ≰ nLeftarrow ⇍ nleftarrow ↚ nLeftrightarrow ⇎ nleftrightarrow ↮ nleq ≰ nleqq ≦\u0338 nleqslant ⩽\u0338 nles ⩽\u0338 ' +
  'nless ≮ nLl ⋘\u0338 nlsim ≴ nLt ≪\u20d2 nlt ≮ nltri ⋪ nltrie ⋬ nLtv ≪\u0338 nmid ∤ NoBreak \u2060 NonBreakingSpace \u00a0 ' +
  'Nopf ℕ nopf \u{1d55f} Not ⫬ NotCongruent ≢ NotCupCap ≭ NotDoubleVerticalBar ∦ NotElement ∉ NotEqual ≠ ' +
  'NotEqualTilde ≂\u0338 NotExists ∄ NotGreater ≯ NotGreaterEqual ≱ NotGreaterFullEqual ≧\u0338 NotGreaterGreater ≫\u0338 ' +
  'NotGreaterLess ≹ NotGreaterSlantEqual ⩾\u0338 NotGreaterTilde ≵ NotHumpDownHump ≎\u0338 NotHumpEqual ≏\u0338 notin ∉ ' +
  'notindot ⋵\u0338 notinE ⋹\u0338 notinva ∉ notinvb ⋷ notinvc ⋶ NotLeftTriangle ⋪ NotLeftTriangleBar ⧏\u0338 ' +
  'NotLeftTriangleEqual ⋬ NotLess ≮ NotLessEqual ≰ NotLessGreater ≸ NotLessLess ≪\u0338 NotLessSlantEqual ⩽\u0338 ' +
  'NotLessTilde ≴ NotNestedGreaterGreater ⪢\u0338 NotNestedLessLess ⪡\u0338 notni ∌ notniva ∌ notnivb ⋾ notnivc ⋽ ' +
  'NotPrecedes ⊀ NotPrecedesEqual ⪯\u0338 NotPrecedesSlantEqual ⋠ NotReverseElement ∌ NotRightTriangle ⋫ ' +
  'NotRightTriangleBar ⧐\u0338 NotRightTriangleEqual ⋭ NotSquareSubset ⊏\u0338 NotSquareSubsetEqual ⋢ ' +
  'NotSquareSuperset ⊐\u0338 NotSquareSupersetEqual ⋣ NotSubset ⊂\u20d2 NotSubsetEqual ⊈ NotSucceeds ⊁ ' +
  'NotSucceedsEqual ⪰\u0338 NotSucceedsSlantEqual ⋡ NotSucceedsTilde ≿\u0338 NotSuperset ⊃\u20d2 NotSupersetEqual ⊉ ' +
  'NotTilde ≁ NotTildeEqual ≄ NotTildeFullEqual ≇ NotTildeTilde ≉ NotVerticalBar ∤ npar ∦ nparallel ∦ nparsl ⫽\u20e5 ' +
  'npart ∂\u0338 npolint ⨔ npr ⊀ nprcue ⋠ npre ⪯\u0338 nprec ⊀ npreceq ⪯\u0338 nrArr ⇏ nrarr ↛ nrarrc ⤳\u0338 nrarrw ↝\u0338 ' +
  'nRightarrow ⇏ nrightarrow ↛ nrtri ⋫ nrtrie ⋭ nsc ⊁ nsccue ⋡ nsce ⪰\u0338 Nscr \u{1d4a9} nscr \u{1d4c3} nshortmid ∤ ' +
  'nshortparallel ∦ nsim ≁ nsime ≄ nsimeq ≄ nsmid ∤ nspar ∦ nsqsube ⋢ nsqsupe ⋣ nsub ⊄ nsubE ⫅\u0338 nsube ⊈ nsubset ⊂\u20d2 ' +
  'nsubseteq ⊈ nsubseteqq ⫅\u0338 nsucc ⊁ nsucceq ⪰\u0338 nsup ⊅ nsupE ⫆\u0338 nsupe ⊉ nsupset ⊃\u20d2 nsupseteq ⊉ ' +
  'nsupseteqq ⫆\u0338 ntgl ≹ ntlg ≸ ntriangleleft ⋪ ntrianglelefteq ⋬ ntriangleright ⋫ ntrianglerighteq ⋭ Nu Ν nu ν num # ' +
  'numero № numsp \u2007 nvap ≍\u20d2 nVDash ⊯ nVdash ⊮ nvDash ⊭ nvdash ⊬ nvge ≥\u20d2 nvgt >\u20d2 nvHarr ⤄ nvinfin ⧞ ' +
  'nvlArr ⤂ nvle ≤\u20d2 nvlt <\u20d2 nvltrie ⊴\u20d2 nvrArr ⤃ nvrtrie ⊵\u20d2 nvsim ∼\u20d2 nwarhk ⤣ nwArr ⇖ nwarr ↖ ' +
  'nwarrow ↖ nwnear ⤧ oast ⊛ ocir ⊚ Ocy О ocy о odash ⊝ Odblac Ő odblac ő odiv ⨸ odot ⊙ odsold ⦼ OElig Œ oelig œ ofcir ⦿ ' +
  'Ofr \u{1d512} ofr \u{1d52c} ogon ˛ ogt ⧁ ohbar ⦵ ohm Ω oint ∮ olarr ↺ olcir ⦾ olcross ⦻ oline ‾ olt ⧀ Omacr Ō omacr ō ' +
  'Omega Ω omega ω Omicron Ο omicron ο omid ⦶ ominus ⊖ Oopf \u{1d546} oopf \u{1d560} opar ⦷ OpenCurlyDoubleQuote “ ' +
  'OpenCurlyQuote ‘ operp ⦹ oplus ⊕ Or ⩔ or ∨ orarr ↻ ord ⩝ order ℴ orderof ℴ origof ⊶ oror ⩖ orslope ⩗ orv ⩛ oS Ⓢ ' +
  'Oscr \u{1d4aa} oscr ℴ osol ⊘ Otimes ⨷ otimes ⊗ otimesas ⨶ ovbar ⌽ OverBar ‾ OverBrace ⏞ OverBracket ⎴ OverParenthesis ⏜ ' +
  'par ∥ parallel ∥ parsim ⫳ parsl ⫽ part ∂ PartialD ∂ Pcy П pcy п percnt % period . permil ‰ perp ⊥ pertenk ‱ Pfr \u{1d513} ' +
  'pfr \u{1d52d} Phi Φ phi φ phiv ϕ phmmat ℳ phone ☎ Pi Π pi π pitchfork ⋔ piv ϖ planck ℏ planckh ℎ plankv ℏ plus + ' +
  'plusacir ⨣ plusb ⊞ pluscir ⨢ plusdo ∔ plusdu ⨥ pluse ⩲ PlusMinus ± plussim ⨦ plustwo ⨧ pm ± Poincareplane ℌ pointint ⨕ ' +
  'Popf ℙ popf \u{1d561} Pr ⪻ pr ≺ prap ⪷ prcue ≼ prE ⪳ pre ⪯ prec ≺ precapprox ⪷ preccurlyeq ≼ Precedes ≺ PrecedesEqual ⪯ ' +
  'PrecedesSlantEqual ≼ PrecedesTilde ≾ preceq ⪯ precnapprox ⪹ precneqq ⪵ precnsim ⋨ precsim ≾ Prime ″ prime ′ primes ℙ ' +
  'prnap ⪹ prnE ⪵ prnsim ⋨ prod ∏ Product ∏ profalar ⌮ profline ⌒ profsurf ⌓ prop ∝ Proportion ∷ Proportional ∝ propto ∝ ' +
  'prsim ≾ prurel ⊰ Pscr \u{1d4ab} pscr \u{1d4c5} Psi Ψ psi ψ puncsp \u2008 Qfr \u{1d514} qfr \u{1d52e} qint ⨌ Qopf ℚ ' +
  'qopf \u{1d562} qprime ⁗ Qscr \u{1d4ac} qscr \u{1d4c6} quaternions ℍ quatint ⨖ quest ? questeq ≟ rAarr ⇛ race ∽\u0331 ' +
  'Racute Ŕ racute ŕ radic √ raemptyv ⦳ Rang ⟫ rang ⟩ rangd ⦒ range ⦥ rangle ⟩ Rarr ↠ rArr ⇒ rarr → rarrap ⥵ rarrb ⇥ ' +
  'rarrbfs ⤠ rarrc ⤳ rarrfs ⤞ rarrhk ↪ rarrlp ↬ rarrpl ⥅ rarrsim ⥴ Rarrtl ⤖ rarrtl ↣ rarrw ↝ rAtail ⤜ ratail ⤚ ratio ∶ ' +
  'rationals ℚ RBarr ⤐ rBarr ⤏ rbarr ⤍ rbbrk ❳ rbrace } rbrack ] rbrke ⦌ rbrksld ⦎ rbrkslu ⦐ Rcaron Ř rcaron ř Rcedil Ŗ ' +
  'rcedil ŗ rceil ⌉ rcub } Rcy Р rcy р rdca ⤷ rdldhar ⥩ rdquo ” rdquor ” rdsh ↳ Re ℜ real ℜ realine ℛ realpart ℜ reals ℝ ' +
  'rect ▭ ReverseElement ∋ ReverseEquilibrium ⇋ ReverseUpEquilibrium ⥯ rfisht ⥽ rfloor ⌋ Rfr ℜ rfr \u{1d52f} rHar ⥤ rhard ⇁ ' +
  'rharu ⇀ rharul ⥬ Rho Ρ rho ρ rhov ϱ RightAngleBracket ⟩ RightArrow → Rightarrow ⇒ rightarrow → RightArrowBar ⇥ ' +
  'RightArrowLeftArrow ⇄ rightarrowtail ↣ RightCeiling ⌉ RightDoubleBracket ⟧ RightDownTeeVector ⥝ RightDownVector ⇂ ' +
  'RightDownVectorBar ⥕ RightFloor ⌋ rightharpoondown ⇁ rightharpoonup ⇀ rightleftarrows ⇄ rightleftharpoons ⇌ ' +
  'rightrightarrows ⇉ rightsquigarrow ↝ RightTee ⊢ RightTeeArrow ↦ RightTeeVector ⥛ rightthreetimes ⋌ RightTriangle ⊳ ' +
  'RightTriangleBar ⧐ RightTriangleEqual ⊵ RightUpDownVector ⥏ RightUpTeeVector ⥜ RightUpVector ↾ RightUpVectorBar ⥔ ' +
  'RightVector ⇀ RightVectorBar ⥓ ring ˚ risingdotseq ≓ rlarr ⇄ rlhar ⇌ rlm \u200f rmoust ⎱ rmoustache ⎱ rnmid ⫮ roang ⟭ ' +
  'roarr ⇾ robrk ⟧ ropar ⦆ Ropf ℝ ropf \u{1d563} roplus ⨮ rotimes ⨵ RoundImplies ⥰ rpar ) rpargt ⦔ rppolint ⨒ rrarr ⇉ ' +
  'Rrightarrow ⇛ rsaquo › Rscr ℛ rscr \u{1d4c7} Rsh ↱ rsh ↱ rsqb ] rsquo ’ rsquor ’ rthree ⋌ rtimes ⋊ rtri ▹ rtrie ⊵ rtrif ▸ ' +
  'rtriltri ⧎ RuleDelayed ⧴ ruluhar ⥨ rx ℞ Sacute Ś sacute ś sbquo ‚ Sc ⪼ sc ≻ scap ⪸ Scaron Š scaron š sccue ≽ scE ⪴ sce ⪰ ' +
  'Scedil Ş scedil ş Scirc Ŝ scirc ŝ scnap ⪺ scnE ⪶ scnsim ⋩ scpolint ⨓ scsim ≿ Scy С scy с sdot ⋅ sdotb ⊡ sdote ⩦ searhk ⤥ ' +
  'seArr ⇘ searr ↘ searrow ↘ semi ; seswar ⤩ setminus ∖ setmn ∖ sext ✶ Sfr \u{1d516} sfr \u{1d530} sfrown ⌢ sharp ♯ SHCHcy Щ ' +
  'shchcy щ SHcy Ш shcy ш ShortDownArrow ↓ ShortLeftArrow ← shortmid ∣ shortparallel ∥ ShortRightArrow → ShortUpArrow ↑ ' +
  'Sigma Σ sigma σ sigmaf ς sigmav ς sim ∼ simdot ⩪ sime ≃ simeq ≃ simg ⪞ simgE ⪠ siml ⪝ simlE ⪟ simne ≆ simplus ⨤ simrarr ⥲ ' +
  'slarr ← SmallCircle ∘ smallsetminus ∖ smashp ⨳ smeparsl ⧤ smid ∣ smile ⌣ smt ⪪ smte ⪬ smtes ⪬\ufe00 SOFTcy Ь softcy ь ' +
  'sol / solb ⧄ solbar ⌿ Sopf \u{1d54a} sopf \u{1d564} spades ♠ spadesuit ♠ spar ∥ sqcap ⊓ sqcaps ⊓\ufe00 sqcup ⊔ ' +
  'sqcups ⊔\ufe00 Sqrt √ sqsub ⊏ sqsube ⊑ sqsubset ⊏ sqsubseteq ⊑ sqsup ⊐ sqsupe ⊒ sqsupset ⊐ sqsupseteq ⊒ squ □ Square □ ' +
  'square □ SquareIntersection ⊓ SquareSubset ⊏ SquareSubsetEqual ⊑ SquareSuperset ⊐ SquareSupersetEqual ⊒ SquareUnion ⊔ ' +
  'squarf ▪ squf ▪ srarr → Sscr \u{1d4ae} sscr \u{1d4c8} ssetmn ∖ ssmile ⌣ sstarf ⋆ Star ⋆ star ☆ starf ★ straightepsilon ϵ ' +
  'straightphi ϕ strns ¯ Sub ⋐ sub ⊂ subdot ⪽ subE ⫅ sube ⊆ subedot ⫃ submult ⫁ subnE ⫋ subne ⊊ subplus ⪿ subrarr ⥹ Subset ⋐ ' +
  'subset ⊂ subseteq ⊆ subseteqq ⫅ SubsetEqual ⊆ subsetneq ⊊ subsetneqq ⫋ subsim ⫇ subsub ⫕ subsup ⫓ succ ≻ succapprox ⪸ ' +
  'succcurlyeq ≽ Succeeds ≻ SucceedsEqual ⪰ SucceedsSlantEqual ≽ SucceedsTilde ≿ succeq ⪰ succnapprox ⪺ succneqq ⪶ ' +
  'succnsim ⋩ succsim ≿ SuchThat ∋ Sum ∑ sum ∑ sung ♪ Sup ⋑ sup ⊃ supdot ⪾ supdsub ⫘ supE ⫆ supe ⊇ supedot ⫄ Superset ⊃ ' +
  'SupersetEqual ⊇ suphsol ⟉ suphsub ⫗ suplarr ⥻ supmult ⫂ supnE ⫌ supne ⊋ supplus ⫀ Supset ⋑ supset ⊃ supseteq ⊇ ' +
  'supseteqq ⫆ supsetneq ⊋ supsetneqq ⫌ supsim ⫈ supsub ⫔ supsup ⫖ swarhk ⤦ swArr ⇙ swarr ↙ swarrow ↙ swnwar ⤪ Tab \t ' +
  'target ⌖ Tau Τ tau τ tbrk ⎴ Tcaron Ť tcaron ť Tcedil Ţ tcedil ţ Tcy Т tcy т tdot \u20db telrec ⌕ Tfr \u{1d517} ' +
  'tfr \u{1d531} there4 ∴ Therefore ∴ therefore ∴ Theta Θ theta θ thetasym ϑ thetav ϑ thickapprox ≈ thicksim ∼ ' +
  'ThickSpace \u205f\u200a thinsp \u2009 ThinSpace \u2009 thkap ≈ thksim ∼ Tilde ∼ tilde ˜ TildeEqual ≃ TildeFullEqual ≅ ' +
  'TildeTilde ≈ timesb ⊠ timesbar ⨱ timesd ⨰ tint ∭ toea ⤨ top ⊤ topbot ⌶ topcir ⫱ Topf \u{1d54b} topf \u{1d565} topfork ⫚ ' +
  'tosa ⤩ tprime ‴ TRADE ™ trade ™ triangle ▵ triangledown ▿ triangleleft ◃ trianglelefteq ⊴ triangleq ≜ triangleright ▹ ' +
  'trianglerighteq ⊵ tridot ◬ trie ≜ triminus ⨺ TripleDot \u20db triplus ⨹ trisb ⧍ tritime ⨻ trpezium ⏢ Tscr \u{1d4af} ' +
  'tscr \u{1d4c9} TScy Ц tscy ц TSHcy Ћ tshcy ћ Tstrok Ŧ tstrok ŧ twixt ≬ twoheadleftarrow ↞ twoheadrightarrow ↠ Uarr ↟ ' +
  'uArr ⇑ uarr ↑ Uarrocir ⥉ Ubrcy Ў ubrcy ў Ubreve Ŭ ubreve ŭ Ucy У ucy у udarr ⇅ Udblac Ű udblac ű udhar ⥮ ufisht ⥾ ' +
  'Ufr \u{1d518} ufr \u{1d532} uHar ⥣ uharl ↿ uharr ↾ uhblk ▀ ulcorn ⌜ ulcorner ⌜ ulcrop ⌏ ultri ◸ Umacr Ū umacr ū ' +
  'UnderBar _ UnderBrace ⏟ UnderBracket ⎵ UnderParenthesis ⏝ Union ⋃ UnionPlus ⊎ Uogon Ų uogon ų Uopf \u{1d54c} ' +
  'uopf \u{1d566} UpArrow ↑ Uparrow ⇑ uparrow ↑ UpArrowBar ⤒ UpArrowDownArrow ⇅ UpDownArrow ↕ Updownarrow ⇕ updownarrow ↕ ' +
  'UpEquilibrium ⥮ upharpoonleft ↿ upharpoonright ↾ uplus ⊎ UpperLeftArrow ↖ UpperRightArrow ↗ Upsi ϒ upsi υ upsih ϒ ' +
  'Upsilon Υ upsilon υ UpTee ⊥ UpTeeArrow ↥ upuparrows ⇈ urcorn ⌝ urcorner ⌝ urcrop ⌎ Uring Ů uring ů urtri ◹ Uscr \u{1d4b0} ' +
  'uscr \u{1d4ca} utdot ⋰ Utilde Ũ utilde ũ utri ▵ utrif ▴ uuarr ⇈ uwangle ⦧ vangrt ⦜ varepsilon ϵ varkappa ϰ varnothing ∅ ' +
  'varphi ϕ varpi ϖ varpropto ∝ vArr ⇕ varr ↕ varrho ϱ varsigma ς varsubsetneq ⊊\ufe00 varsubsetneqq ⫋\ufe00 ' +
  'varsupsetneq ⊋\ufe00 varsupsetneqq ⫌\ufe00 vartheta ϑ vartriangleleft ⊲ vartriangleright ⊳ Vbar ⫫ vBar ⫨ vBarv ⫩ Vcy В ' +
  'vcy в VDash ⊫ Vdash ⊩ vDash ⊨ vdash ⊢ Vdashl ⫦ Vee ⋁ vee ∨ veebar ⊻ veeeq ≚ vellip ⋮ Verbar ‖ verbar | Vert ‖ vert | ' +
  'VerticalBar ∣ VerticalLine | VerticalSeparator ❘ VerticalTilde ≀ VeryThinSpace \u200a Vfr \u{1d519} vfr \u{1d533} vltri ⊲ ' +
  'vnsub ⊂\u20d2 vnsup ⊃\u20d2 Vopf \u{1d54d} vopf \u{1d567} vprop ∝ vrtri ⊳ Vscr \u{1d4b1} vscr \u{1d4cb} vsubnE ⫋\ufe00 ' +
  'vsubne ⊊\ufe00 vsupnE ⫌\ufe00 vsupne ⊋\ufe00 Vvdash ⊪ vzigzag ⦚ Wcirc Ŵ wcirc ŵ wedbar ⩟ Wedge ⋀ wedge ∧ wedgeq ≙ ' +
  'weierp ℘ Wfr \u{1d51a} wfr \u{1d534} Wopf \u{1d54e} wopf \u{1d568} wp ℘ wr ≀ wreath ≀ Wscr \u{1d4b2} wscr \u{1d4cc} ' +
  'xcap ⋂ xcirc ◯ xcup ⋃ xdtri ▽ Xfr \u{1d51b} xfr \u{1d535} xhArr ⟺ xharr ⟷ Xi Ξ xi ξ xlArr ⟸ xlarr ⟵ xmap ⟼ xnis ⋻ xodot ⨀ ' +
  'Xopf \u{1d54f} xopf \u{1d569} xoplus ⨁ xotime ⨂ xrArr ⟹ xrarr ⟶ Xscr \u{1d4b3} xscr \u{1d4cd} xsqcup ⨆ xuplus ⨄ xutri △ ' +
  'xvee ⋁ xwedge ⋀ YAcy Я yacy я Ycirc Ŷ ycirc ŷ Ycy Ы ycy ы Yfr \u{1d51c} yfr \u{1d536} YIcy Ї yicy ї Yopf \u{1d550} ' +
  'yopf \u{1d56a} Yscr \u{1d4b4} yscr \u{1d4ce} YUcy Ю yucy ю Yuml Ÿ Zacute Ź zacute ź Zcaron Ž zcaron ž Zcy З zcy з Zdot Ż ' +
  'zdot ż zeetrf ℨ ZeroWidthSpace \u200b Zeta Ζ zeta ζ Zfr ℨ zfr \u{1d537} ZHcy Ж zhcy ж zigrarr ⇝ Zopf ℤ zopf \u{1d56b} ' +
  'Zscr \u{1d4b5} zscr \u{1d4cf} zwj \u200d zwnj \u200c';

function table(source: string): ReadonlyMap<string, string> {
  const words = source.split(' '), result = new Map<string, string>();
  for (let i = 0; i < words.length; i += 2) result.set(words[i]!, words[i + 1]!);
  return result;
}

let old: ReadonlyMap<string, string> | undefined, all: ReadonlyMap<string, string> | undefined;

// The characters a name stands for, if it has a semicolon after it, or if it is one of those that need none.
export const entity = (name: string): string | undefined => (all ??= new Map([...oldEntities(), ...table(NEW)])).get(name);
export const oldEntity = (name: string): string | undefined => oldEntities().get(name);
const oldEntities = (): ReadonlyMap<string, string> => (old ??= table(OLD));
