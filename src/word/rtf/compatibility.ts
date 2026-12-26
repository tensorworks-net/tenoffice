// What programs of old did differently: flags, which WordprocessingML has other names for. For most of them the word is there if
// something is done as of old. For others it says that it is done as today, so that files that say nothing are of old: that is
// what LibreOffice makes of them, and the files that Word writes have all of these words unless something is as of old.
import { entryOf } from '../../core/entries.ts';
import { type Codec, type ReadWord } from './codec.ts';

type Flags = Readonly<Record<string, string | boolean>>;

const OLD: Readonly<Record<string, string>> = {
  notabind: 'noTabHangInd', wraptrsp: 'wrapTrailSpaces', prcolbl: 'printColBlack', noextrasprl: 'noSpaceRaiseLower', nocolbal: 'noColumnBalance', cvmme: 'convMailMergeEsc',
  sprstsp: 'suppressTopSpacing', sprsspbf: 'suppressSpBfAfterPgBrk', otblrul: 'useSingleBorderforContiguousCells', swpbdr: 'swapBordersFacingPages',
  brkfrm: 'showBreaksInFrames', sprslnsp: 'suppressTopSpacingWP', subfontbysize: 'subFontBySize', truncatefontheight: 'truncateFontHeightsLikeWP6',
  truncex: 'noExtraLineSpacing', bdbfhdr: 'printBodyTextBeforeHeader', lytprtmet: 'usePrinterMetrics', msmcap: 'mwSmallCaps', nolead: 'noLeading',
  oldlinewrap: 'lineWrapLikeWord6', sprsbsp: 'suppressBottomSpacing', wpjst: 'wpJustification', wpsp: 'wpSpaceWidth', oldas: 'autoSpaceLikeWord95',
  bdrrlswsix: 'doNotSuppressParagraphBorders', ApplyBrkRules: 'applyBreakingRules', noafcnsttbl: 'doNotAutofitConstrainedTables',
  noindnmbrts: 'doNotUseIndentAsNumberingTabStop', felnbrelev: 'useAltKinsokuLineBreakRules', indrlsweleven: 'doNotSuppressIndentation',
  nocxsptable: 'allowSpaceOfSameStyleInTable', notcvasp: 'doNotVertAlignCellWithSp', notvatxbx: 'doNotVertAlignInTxbx', hwelev: 'displayHangulFixedWidth',
  afelev: 'autofitToFirstFixedWidthCell', cachedcolbal: 'cachedColBalance', utinl: 'underlineTabInNumList', notbrkcnstfrctbl: 'doNotBreakConstrainedForcedTable',
  krnprsnet: 'useAnsiKerningPairs', usenormstyforlist: 'useNormalStyleForList', dntulspace: 'spacingInWholePoints',
};
const NEW: Readonly<Record<string, string>> = {
  htmautsp: 'doNotUseHTMLParagraphAutoSpacing', nobrkwrptbl: 'doNotBreakWrappedTables', spltpgpar: 'splitPgBreakAndParaMark', snaptogridincell: 'doNotSnapToGridInCell',
  wrppunct: 'doNotWrapTextWithPunct', asianbrkrule: 'doNotUseEastAsianBreakRules', newtblstyruls: 'useWord2002TableStyleRules', nogrowautofit: 'growAutofit',
  lyttblrtgr: 'layoutTableRowsApart', lytcalctblwd: 'layoutRawTableWidth', alntblind: 'alignTablesRowByRow', useltbaln: 'forgetLastTabAlignment',
  nolnhtadjtbl: 'adjustLineHeightInTable', nospaceforul: 'spaceForUL', dntblnsbdb: 'balanceSingleByteDoubleByteWidth', noultrlspc: 'ulTrailSpace',
  noxlattoyen: 'doNotLeaveBackslashAlone', expshrtn: 'doNotExpandShiftReturn', splytwnine: 'shapeLayoutLikeWW8', ftnlytwnine: 'footnoteLayoutLikeWW8',
  lnbrkrule: 'useWord97LineBreakRules', allowfieldendsel: 'selectFldWithFirstOrLastChar',
};

export interface RawCompatibility {
  readonly compatibility?: Flags;
  readonly averageBlanks?: true;           // see Settings
  readonly modern?: ReadonlySet<string>;   // the words of NEW that are there
  readonly styleFont?: number;             // \stshfdbch, for East Asian text, as in files of Word 2002 and later: they widen blanks only if it is made for that
}

export const compatibility: Codec<RawCompatibility> = {
  words: Object.fromEntries([
    ...Object.entries(OLD).map(([word, name]): [string, ReadWord<RawCompatibility>] => [word, (props, value) => { if (value !== 0) props.compatibility = { ...props.compatibility, [name]: true }; }]),
    ...Object.keys(NEW).map((word): [string, ReadWord<RawCompatibility>] => [word, (props) => { props.modern = new Set(props.modern).add(word); }]),
    ['stshfdbch', (props, value = 0) => { props.styleFont = value; }],
  ]),
  write: ({ compatibility: flags = {}, averageBlanks }) => Object.entries(OLD).filter(([, name]) => entryOf(flags, name) === true).map(([word]) => `\\${word}`).join('')
    + Object.entries(NEW).filter(([word, name]) => entryOf(flags, name) !== true && !(word === 'dntblnsbdb' && averageBlanks)).map(([word]) => `\\${word}`).join(''),
};

export function compatibilityOf({ compatibility = {}, modern = new Set() }: RawCompatibility, widensBlanks: boolean): Flags {
  // Lines that end with \line are stretched in LibreOffice without \expshrtn as well: where a file has none of these words, that is what is meant.
  const old = Object.entries(NEW).filter(([word]) => !modern.has(word) && (word !== 'expshrtn' || modern.size > 0) && (word !== 'dntblnsbdb' || widensBlanks));
  return { ...compatibility, ...Object.fromEntries(old.map(([, name]) => [name, true])), useFELayout: true }; // only docx has to ask for East Asian text to be set as such
}
