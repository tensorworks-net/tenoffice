// What [MS-DOC] 2.6 allows as the value of each modification (sprm) in a Word file. One without a rule here may have any
// value of the size that its code says.

export const u16 = (data: Uint8Array, at = 0): number => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);
export const i16 = (data: Uint8Array, at = 0): number => (u16(data, at) << 16) >> 16;
export const u32 = (data: Uint8Array, at = 0): number => (u16(data, at) | (u16(data, at + 2) << 16)) >>> 0;
export const i32 = (data: Uint8Array, at = 0): number => u32(data, at) | 0;

export interface Modification { readonly code: number; readonly value: Uint8Array }

const NAMES = `
0800 CFRMarkDel 0801 CFRMarkIns 0802 CFFldVanish 6A03 CPicLocation 4804 CIbstRMark 6805 CDttmRMark 0806 CFData 4807 CIdslRMark 6A09 CSymbol
080A CFOle2 2A0C CHighlight 0811 CFWebHidden 6815 CRsidProp 6816 CRsidText 6817 CRsidRMDel 0818 CFSpecVanish C81A CFMathPr 4A30 CIstd
CA31 CIstdPermute 2A33 CPlain 2A34 CKcd 0835 CFBold 0836 CFItalic 0837 CFStrike 0838 CFOutline 0839 CFShadow 083A CFSmallCaps 083B CFCaps
083C CFVanish 2A3E CKul 8840 CDxaSpace 2A42 CIco 4A43 CHps 4845 CHpsPos CA47 CMajority 2A48 CIss 484B CHpsKern 484E CHresi 4A4F CRgFtc0
4A50 CRgFtc1 4A51 CRgFtc2 4852 CCharScale 2A53 CFDStrike 0854 CFImprint 0855 CFSpec 0856 CFObj CA57 CPropRMark90 0858 CFEmboss 2859 CSfxText
085A CFBiDi 085B CUnnamedToo 085C CFBoldBi 085D CFItalicBi 4A5E CFtcBi 485F CLidBi 4A60 CIcoBi 4A61 CHpsBi CA62 CDispFldRMark 4863 CIbstRMarkDel
6864 CDttmRMarkDel 6865 CBrc80 4866 CShd80 4867 CIdslRMarkDel 0868 CFUsePgsuSettings 486D CRgLid0_80 486E CRgLid1_80 286F CIdctHint 6870 CCv CA71 CShd
CA72 CBrc 4873 CRgLid0 4874 CRgLid1 0875 CFNoProof CA76 CFitText 6877 CCvUl CA78 CFELayout 2879 CLbcCRJ 0882 CFComplexScripts 2A83 CWall
CA85 CCnf 2A86 CNeedFontFixup 6887 CPbiIBullet 486B CUnnamed 4888 CPbiGrf CA89 CPropRMark 2A90 CFSdtVanish
4600 PIstd C601 PIstdPermute 2602 PIncLvl 2403 PJc80 2405 PFKeep 2406 PFKeepFollow 2407 PFPageBreakBefore 260A PIlvl 460B PIlfo
240C PFNoLineNumb C60D PChgTabsPapx 840E PDxaRight80 840F PDxaLeft80 4610 PNest80 8411 PDxaLeft180 6412 PDyaLine A413 PDyaBefore A414 PDyaAfter
C615 PChgTabs 2416 PFInTable 2417 PFTtp 8418 PDxaAbs 8419 PDyaAbs 841A PDxaWidth 261B PPc 2423 PWr 6424 PBrcTop80 6425 PBrcLeft80
6426 PBrcBottom80 6427 PBrcRight80 6428 PBrcBetween80 6629 PBrcBar80 242A PFNoAutoHyph 442B PWHeightAbs 442C PDcs 442D PShd80 842E PDyaFromText
842F PDxaFromText 2430 PFLocked 2431 PFWidowControl 2433 PFKinsoku 2434 PFWordWrap 2435 PFOverflowPunct 2436 PFTopLinePunct 2437 PFAutoSpaceDE
2438 PFAutoSpaceDN 4439 PWAlignFont 443A PFrameTextFlow 2640 POutLvl 2441 PFBiDi 2443 PFNumRMIns C645 PNumRM 6646 PHugePapx
2447 PFUsePgsuSettings 2448 PFAdjustRight 6649 PItap 664A PDtap 244B PFInnerTableCell 244C PFInnerTtp C64D PShd C64E PBrcTop C64F PBrcLeft
C650 PBrcBottom C651 PBrcRight C652 PBrcBetween C653 PBrcBar 4455 PDxcRight 4456 PDxcLeft 4457 PDxcLeft1 4458 PDylBefore 4459 PDylAfter
245A PFOpenTch 245B PFDyaBeforeAuto 245C PFDyaAfterAuto 845D PDxaRight 845E PDxaLeft 465F PNest 8460 PDxaLeft1 2461 PJc 2462 PFNoAllowOverlap
2664 PWall 6465 PIpgp C666 PCnf 6467 PRsid C669 PIstdListPermute 646B PTableProps C66C PTIstdInfo 246D PFContextualSpacing C66F PPropRMark
C63E PAnld80 6654 PUnnamed 2470 PFMirrorIndents 2471 PTtwo
5400 TJc90 9601 TDxaLeft 9602 TDxaGapHalf 3403 TFCantSplit90 3404 TTableHeader D605 TTableBorders80 9407 TDyaRowHeight D608 TDefTable
D609 TDefTableShd80 740A TTlp 560B TFBiDi D60C TDefTableShd3rd 360D TPc 940E TDxaAbs 940F TDyaAbs 9410 TDxaFromText 9411 TDyaFromText
D612 TDefTableShd D613 TTableBorders F614 TTableWidth 3615 TFAutofit D616 TDefTableShd2nd F617 TWidthBefore F618 TWidthAfter 3619 TFKeepFollow
D61A TBrcTopCv D61B TBrcLeftCv D61C TBrcBottomCv D61D TBrcRightCv 941E TDxaFromTextRight 941F TDyaFromTextBottom D620 TSetBrc80 7621 TInsert
5622 TDelete 7623 TDxaCol 5624 TMerge 5625 TSplit 7629 TTextFlow D62B TVertMerge D62C TVertAlign D62D TSetShd D62E TSetShdOdd D62F TSetBrc
D632 TCellPadding D633 TCellSpacingDefault D634 TCellPaddingDefault D635 TCellWidth F636 TFitText D639 TFCellNoWrap 563A TIstd D63E TCellPaddingStyle
D642 TCellFHideMark D660 TSetShdTable F661 TWidthIndent D662 TCellBrcType 5664 TFBiDi90 3465 TFNoAllowOverlap 3466 TFCantSplit D667 TPropRMark
3668 TWall 7469 TIpgp D66A TCnf D670 TDefTableShdRaw D671 TDefTableShdRaw2nd D672 TDefTableShdRaw3rd 7479 TRsid 347C TCellVertAlignStyle
347D TCellNoWrapStyle D47F TCellBrcTopStyle D680 TCellBrcBottomStyle D681 TCellBrcLeftStyle D682 TCellBrcRightStyle D683 TCellBrcInsideHStyle
D684 TCellBrcInsideVStyle D685 TCellBrcTL2BRStyle D686 TCellBrcTR2BLStyle D687 TCellShdStyle 3488 TCHorzBands 3489 TCVertBands 548A TJc
3000 ScnsPgn 3001 SiHeadingPgn F203 SDxaColWidth F204 SDxaColSpacing 3005 SFEvenlySpaced 3006 SFProtected 5007 SDmBinFirst 5008 SDmBinOther
3009 SBkc 300A SFTitlePage 500B SCcolumns 900C SDxaColumns 300E SNfcPgn 3011 SFPgnRestart 3012 SFEndnote 3014 SUnnamed 3013 SLnc 5015 SNLnnMod 9016 SDxaLnn
B017 SDyaHdrTop B018 SDyaHdrBottom 3019 SLBetween 301A SVjc 501B SLnnMin 501C SPgnStart97 301D SBOrientation B01F SXaPage B020 SYaPage
B021 SDxaLeft B022 SDxaRight 9023 SDyaTop 9024 SDyaBottom B025 SDzaGutter 5026 SDmPaperReq 3228 SFBiDi 322A SFRTLGutter 702B SBrcTop80
702C SBrcLeft80 702D SBrcBottom80 702E SBrcRight80 522F SPgbProp 7030 SDxtCharSpace 9031 SDyaLinePitch 5032 SClm 5033 STextFlow D234 SBrcTop
D235 SBrcLeft D238 SOlstAnm D236 SBrcBottom D237 SBrcRight 3239 SWall 703A SRsid 303B SFpc 303C SRncFtn 303E SRncEdn 503F SNFtn 5040 SNfcFtnRef 5041 SNEdn
5042 SNfcEdnRef D202 SOlstAnm80 D243 SPropRMark 7044 SPgnStart`;
const LIST = NAMES.trim().split(/\s+/);
export const NAME: ReadonlyMap<number, string> = new Map(LIST.flatMap((code, i) => (i % 2 ? [] : [[parseInt(code, 16), LIST[i + 1]!]])));
export const CODE: Readonly<Record<string, number>> = Object.fromEntries([...NAME].map(([code, name]) => [name, code]));

// ---- kinds of values ----

type Rule = (value: Uint8Array) => boolean;
const MOST = 31680;
const isIn = (least: number, most: number) => (value: number): boolean => value >= least && value <= most;
const signed = (value: Uint8Array): number => (value.length === 1 ? (value[0]! << 24) >> 24 : value.length === 2 ? i16(value) : i32(value));
const unsigned = (value: Uint8Array): number => (value.length === 1 ? value[0]! : value.length === 2 ? u16(value) : u32(value));

const range = (least: number, most: number): Rule => (value) => isIn(least, most)(least < 0 ? signed(value) : unsigned(value));
const among = (...allowed: readonly number[]): Rule => (value) => allowed.includes(unsigned(value));
const long = (...lengths: readonly number[]): Rule => (value) => lengths.includes(value.length);
const flag = range(0, 1), toggle = among(0, 1, 0x80, 0x81), length = range(-MOST, MOST), position = range(1 - MOST, MOST + 1), positive = range(0, MOST);

const isDate = (value: number): boolean => (value & 63) <= 59 && ((value >> 6) & 31) <= 23 && ((value >> 16) & 15) <= 12 && value >>> 29 <= 6;
const isLine = (type: number): boolean => type !== 2 && type !== 4; // numbers that the specification leaves out
const isBorder80 = (value: Uint8Array, at = 0): boolean => u32(value, at) === 0xffffffff || (value[at + 1]! < 0x1a && isLine(value[at + 1]!) && value[at + 2]! <= 16);
const border80: Rule = (value) => isBorder80(value);
const isColor = (value: Uint8Array, at = 0): boolean => value[at + 3] === 0 || value[at + 3] === 0xff;
const isBorder = (value: Uint8Array, at = 0, pages = false): boolean =>
  value[at + 5] === 0xff || (isColor(value, at) && ((value[at + 5]! <= 0x1b && isLine(value[at + 5]!)) || (pages && isIn(0x40, 0xe3)(value[at + 5]!) && value[at + 4]! < 32)));
const border: Rule = (value) => value.length === 8 && isBorder(value), pageBorder: Rule = (value) => value.length === 8 && isBorder(value, 0, true);
const isPattern = (pattern: number): boolean => pattern <= 0x0d || isIn(0x0e, 0x3e)(pattern) || pattern === 0xffff;
const isShading = (value: Uint8Array, at = 0): boolean => isColor(value, at) && isColor(value, at + 4) && isPattern(u16(value, at + 8));
const shading: Rule = (value) => value.length === 10 && isShading(value);
const shadings = (most: number): Rule => (value) => value.length % 10 === 0 && value.length <= most * 10 && Array.from({ length: value.length / 10 }, (_, i) => isShading(value, i * 10)).every(Boolean);
const changed: Rule = (value) => value.length === 7 && value[0]! <= 1 && isDate(u32(value, 3));
const colors: Rule = (value) => value.length % 4 === 0 && value.every((byte, i) => i % 4 !== 3 || byte === 0 || byte === 0xff);

const isAscending = (numbers: readonly number[], isStrict = false): boolean => numbers.every((number, i) => !i || (isStrict ? number > numbers[i - 1]! : number >= numbers[i - 1]!));
const list = (value: Uint8Array, at: number, count: number): number[] => Array.from({ length: count }, (_, i) => i16(value, at + i * 2));
// Tabs that are taken away (with how near they have to be), and tabs that are added.
const tabs = (hasDistance: boolean): Rule => (value) => {
  const gone = value[0]!, from = 1 + gone * (hasDistance ? 4 : 2), added = value[from] ?? 0;
  return gone <= 64 && added <= 64 && value.length === from + 1 + added * 3 && [list(value, 1, gone), list(value, from + 1, added)].every((places) => isAscending(places, true) && places.every(isIn(-MOST, MOST)));
};
// How wide a table or something in it is: nothing, automatic, fiftieths of a percent or twips.
const width = (least: number, isWhole: boolean): Rule => (value) => {
  const kind = value[0]!, wide = i16(value, 1);
  return kind === 0 || kind === 1 ? wide === 0 || kind === 1 : kind === 2 ? isIn(least && -30000, 30000)(wide) : (kind === 3 || (!isWhole && kind === 0x13)) && isIn(least, MOST)(wide);
};
const margin = (cells: 'one' | 'all', most: number, ...kinds: readonly number[]): Rule => (value) =>
  value.length === 6 && value[0]! < value[1]! && (cells === 'one' || (value[0] === 0 && value[1] === 1)) && value[2]! < 16 && kinds.includes(value[3]!) && (value[3] === 0 ? u16(value, 4) === 0 : u16(value, 4) <= most);
const cells: Rule = (value) => value[0]! < value[1]! && value[1]! <= 63;

function row(value: Uint8Array): boolean {
  const count = value[0]!, edges = list(value, 1, count + 1), defined = (value.length - 1 - edges.length * 2) / 20;
  return count <= 63 && Number.isInteger(defined) && defined >= 0 && isAscending(edges) && edges.every(isIn(-MOST, MOST))
    && Array.from({ length: Math.min(count, defined) }, (_, i) => 1 + edges.length * 2 + i * 20).every((at) => i16(value, at + 2) >= 0 && [4, 8, 12, 16].every((side) => isBorder80(value, at + side)));
}

const RULES: Readonly<Record<string, Rule>> = {
  ...Object.fromEntries(LIST.filter((name) => /^[CPTS]F[A-Z]/.test(name)).map((name) => [name, name.startsWith('C') ? toggle : flag])), CFMathPr: long(1), TFitText: () => true, CFData: flag, CFitText: long(8), CFELayout: long(6), CFtcBi: () => true, TFBiDi: flag,
  TFCellNoWrap: (value) => value.length === 3 && cells(value) && value[2]! <= 1,
  CDttmRMark: (value) => isDate(u32(value)), CDttmRMarkDel: (value) => isDate(u32(value)), CHighlight: range(0, 16), CIco: range(0, 16), CIcoBi: range(0, 16), CPlain: among(0), CKcd: range(0, 4),
  CKul: among(0, 1, 2, 3, 4, 6, 7, 9, 10, 11, 20, 23, 25, 26, 27, 39, 43, 55), CDxaSpace: length, CHps: range(0, 3276), CHpsPos: range(-3168, 3168), CIss: range(0, 2), CHpsKern: range(0, 3276),
  CCharScale: range(1, 600), CSfxText: range(0, 6), CHpsBi: range(0, 3276), CBrc80: border80, CBrc: border, CShd: shading, CCv: isColor, CCvUl: isColor, CLbcCRJ: range(0, 3), CIdctHint: range(0, 2),
  CPropRMark90: changed, CPropRMark: changed, CIdslRMark: range(0, 0x0e), CIdslRMarkDel: range(0, 0x0e),
  PJc80: range(0, 5), PJc: among(0, 1, 2, 3, 4, 5, 7, 8, 9), PIlvl: range(0, 12), PIlfo: (value) => u16(value) <= 0x7ff || u16(value) >= 0xf801,
  PChgTabsPapx: tabs(false), PChgTabs: tabs(true), PDxaRight80: length, PDxaLeft80: length, PNest80: length, PDxaLeft180: length, PDxaRight: length, PDxaLeft: length, PNest: length, PDxaLeft1: length,
  PDyaLine: (value) => u16(value, 2) <= 1 && isIn(u16(value, 2) ? 0 : -MOST, MOST)(i16(value)), PDyaBefore: positive, PDyaAfter: positive, PDylBefore: range(-20, MOST), PDylAfter: range(-20, MOST),
  PDxaAbs: position, PDyaAbs: position, PDxaWidth: positive, PWr: range(0, 5), PDyaFromText: positive, PDxaFromText: positive, PWHeightAbs: (value) => u16(value) !== 0x8000 && (u16(value) & 0x7fff) <= MOST,
  ...Object.fromEntries(['Top', 'Left', 'Bottom', 'Right', 'Between', 'Bar'].flatMap((side) => [[`PBrc${side}80`, border80], [`PBrc${side}`, border]])), PShd: shading, PWAlignFont: range(0, 4),
  PFrameTextFlow: range(0, 5), POutLvl: range(0, 9), PItap: (value) => i32(value) >= 0, PTtwo: range(0, 4), PPropRMark: changed, PNumRM: long(128),
  TJc90: range(0, 2), TJc: range(0, 2), TDxaLeft: length, TDxaGapHalf: positive, TDyaRowHeight: length, TTableBorders80: (value) => value.length === 24 && [0, 4, 8, 12, 16, 20].every((at) => isBorder80(value, at)),
  TTableBorders: (value) => value.length === 48 && [0, 8, 16, 24, 32, 40].every((at) => isBorder(value, at)), TDefTable: row, TDefTableShd80: (value) => value.length % 2 === 0 && value.length <= 126,
  TDefTableShd: shadings(22), TDefTableShd2nd: shadings(22), TDefTableShd3rd: shadings(19), TDefTableShdRaw: shadings(22), TDefTableShdRaw2nd: shadings(22), TDefTableShdRaw3rd: shadings(19),
  TDxaAbs: position, TDyaAbs: position, TDxaFromText: positive, TDyaFromText: positive, TDxaFromTextRight: positive, TDyaFromTextBottom: positive, TTableWidth: width(0, true), TWidthIndent: width(-MOST, true),
  TWidthBefore: width(0, false), TWidthAfter: width(0, false), TBrcTopCv: colors, TBrcLeftCv: colors, TBrcBottomCv: colors, TBrcRightCv: colors, TInsert: (value) => value[0]! + value[1]! <= 63 && value[1]! > 0 && isIn(0, MOST)(i16(value, 2)),
  TDelete: cells, TMerge: cells, TSplit: cells, TDxaCol: cells, TTextFlow: (value) => cells(value) && [0, 1, 3, 4, 5].includes(u16(value, 2)), TVertMerge: (value) => value.length === 2 && value[0]! < 63 && [0, 1, 3].includes(value[1]!),
  TVertAlign: (value) => value.length === 3 && cells(value) && value[2]! <= 2, TSetShd: (value) => value.length === 12 && cells(value) && isShading(value, 2), TSetShdOdd: (value) => value.length === 12 && cells(value) && isShading(value, 2),
  TSetBrc: (value) => value.length === 11 && cells(value) && value[2]! < 64 && isBorder(value, 3), TSetBrc80: (value) => value.length === 7 && cells(value) && value[2]! < 64 && isBorder80(value, 3),
  TCellPadding: margin('one', MOST, 0, 3), TCellSpacingDefault: (value) => margin('all', 15840, 0, 3, 0x13)(value) && value[2] === 15, TCellPaddingDefault: margin('all', MOST, 0, 3), TCellPaddingStyle: margin('all', MOST, 3),
  TCellWidth: (value) => value.length === 5 && cells(value) && value[2]! <= 3, TCellFHideMark: (value) => value.length === 3 && cells(value) && value[2]! <= 1, TCellBrcType: (value) => value.length % 4 === 0, TPropRMark: changed,
  TCHorzBands: range(1, 3), TCVertBands: range(1, 3), TSetShdTable: shading,
  SiHeadingPgn: range(0, 9), ScnsPgn: range(0, 4), SDxaColWidth: (value) => value[0]! <= 43 && isIn(718, MOST)(u16(value, 1)), SDxaColSpacing: (value) => value[0]! <= 42 && isIn(0, MOST)(u16(value, 1)), SBkc: range(0, 4), SCcolumns: range(0, 43),
  SDxaColumns: positive, SLnc: range(0, 2), SNLnnMod: range(0, 100), SDxaLnn: (value) => u16(value) <= MOST || u16(value) === 0x8001, SDyaHdrTop: positive, SDyaHdrBottom: positive, SVjc: range(0, 3), SLnnMin: range(0, 32766), SBOrientation: among(1, 2), SXaPage: range(144, MOST), SYaPage: range(144, MOST),
  SDxaLeft: positive, SDxaRight: positive, SDyaTop: range(-31665, 31665), SDyaBottom: range(-31665, 31665), SDzaGutter: positive, SDxtCharSpace: range(-670925, 6488064), SDyaLinePitch: range(1, MOST), SClm: range(0, 3),
  STextFlow: range(0, 5), SFpc: range(0, 2), SRncFtn: range(0, 2), SRncEdn: range(0, 1), SNFtn: range(0, 16383), SNEdn: range(0, 16383), SPgnStart: range(0, 2147483646), SPropRMark: changed,
  ...Object.fromEntries(['Top', 'Left', 'Bottom', 'Right'].flatMap((side) => [[`SBrc${side}80`, () => true], [`SBrc${side}`, pageBorder]])),
};

// What is wrong with one, or undefined.
export function wrongValue({ code, value }: Modification): string | undefined {
  const name = NAME.get(code), rule = name === undefined ? undefined : RULES[name];
  if (name === undefined) return `there is no modification 0x${code.toString(16)}`;
  return !rule || rule(value) ? undefined : `${name} may not be ${[...value.subarray(0, 24)].map((byte) => byte.toString(16).padStart(2, '0')).join(' ')}`;
}

// ---- lists of them ----

const SIZES = [1, 1, 2, 4, 2, 2, 0, 3];
export const KIND = { paragraph: 1, character: 2, picture: 3, section: 4, table: 5 } as const;
export const kindOf = (code: number): number => (code >> 10) & 7;

// All of them, and whether the data holds nothing but whole ones.
export function modifications(data: Uint8Array): { readonly list: readonly Modification[]; readonly isWhole: boolean } {
  const found: Modification[] = [];
  let at = 0;
  while (at + 2 < data.length) {
    const code = u16(data, at), size = SIZES[code >> 13]!, first = data[at + 2]!;
    const [head, long] = code === CODE.TDefTable ? [2, u16(data, at + 2) - 1] : size ? [0, size]
      : code === CODE.PChgTabs && first === 255 ? [1, 2 + data[at + 3]! * 4 + (data[at + 4 + data[at + 3]! * 4] ?? 0) * 3] : [1, first];
    const from = at + 2 + head;
    if (from + long > data.length || long < 0) return { list: found, isWhole: false };
    found.push({ code, value: data.subarray(from, from + long) });
    at = from + long;
  }
  return { list: found, isWhole: at === data.length };
}
