// The records of [MS-XLS]: their numbers (2.3), what may follow what (2.1.7.20), and how long those are that have one size.
// Out of the rules are left what goes on with another record (Continue and the like), the cells, which xls.ts looks at, and
// charts inside of sheets, which are looked at by themselves. Unlike there, any number of CrtMlFrt may stand together, also
// at the end of a group of a chart (CRT): so does Excel. A table may have more than one AutoFilter12,
// for each is of one column. There may be less than 16 XFExt: more is said only of looks that have more, which in Excel's
// own files are always enough. And dialogs have widths of columns, sounds and all of the protection, as Excel writes them.
import { grammarOf } from './grammar.ts';

const NUMBERS = `
6 Formula a EOF c CalcCount d CalcMode e CalcPrecision f CalcRefMode 10 CalcDelta 11 CalcIter 12 Protect 13 Password 14 Header 15 Footer 17 ExternSheet
18 Lbl 19 WinProtect 1a VerticalPageBreaks 1b HorizontalPageBreaks 1c Note 1d Selection 22 Date1904 23 ExternName 26 LeftMargin 27 RightMargin
28 TopMargin 29 BottomMargin 2a PrintRowCol 2b PrintGrid 2f FilePass 31 Font 33 PrintSize 3c Continue 3d Window1 40 Backup 41 Pane 42 CodePage 4d Pls
50 DCon 51 DConRef 52 DConName 55 DefColWidth 59 XCT 5a CRN 5b FileSharing 5c WriteAccess 5d Obj 5e Uncalced 5f CalcSaveRecalc 60 Template 61 Intl
63 ObjProtect 7d ColInfo 80 Guts 81 WsBool 82 GridSet 83 HCenter 84 VCenter 85 BoundSheet8 86 WriteProtect 8c Country 8d HideObj 90 Sort 92 Palette
97 Sync 98 LPr 99 DxGCol 9a FnGroupName 9b FilterMode 9c BuiltInFnGroupCount 9d AutoFilterInfo 9e AutoFilter a0 Scl a1 Setup ab GCW ae ScenMan af Scenario
b0 SxView b1 Sxvd b2 SXVI b4 SxIvd b5 SXLI b6 SXPI b8 DocRoute b9 RecipName bd MulRk be MulBlank c1 Mms c5 SXDI cd SXString d0 SXTbl d1 SxTbrgiitm d2 SxTbpg
d3 ObProj d5 SXStreamID d7 DBCell da BookBool dc DbOrParamQry dd ScenarioProtect de OleObjectSize e0 XF e1 InterfaceHdr e2 InterfaceEnd e3 SXVS
e5 MergeCells e9 BkHim eb MsoDrawingGroup ec MsoDrawing ed MsoDrawingSelection ef PhoneticInfo f0 SxRule f1 SXEx f2 SxFilt f4 SxDXF f5 SxItm f7 SxSelect
fb SxFormat fc SST fd LabelSst ff ExtSST 100 SXVDEx 13d RRTabId 13f RRSort 15f LRng 160 UsesELFs 161 DSF 1a9 UserBView 1aa UserSViewBegin
1ab UserSViewEnd 1ad Qsi 1ae SupBook 1af Prot4Rev 1b0 CondFmt 1b1 CF 1b2 DVal 1b5 DConBin 1b6 TxO 1b7 RefreshAll 1b8 HLink 1ba CodeName
1bc Prot4RevPass 1bd ObNoMacros 1be Dv 1c0 Excel9File 1c1 RecalcId 1c2 EntExU2 200 Dimensions 201 Blank 203 Number 204 Label 205 BoolErr 207 String
208 Row 20b Index 221 Array 225 DefaultRowHeight 236 Table 23e Window2 27e RK 293 Style 418 BigName 41e Format 43c ContinueBigName 4bc ShrFmla
800 HLinkTooltip 801 WebPub 802 QsiSXTag 803 DBQueryExt 804 ExtString 805 TxtQry 806 Qsir 807 Qsif 809 BOF 80a OleDbConn 80b WOpt 80c SXViewEx 80d SXTH
80e SXPIEx 80f SXVDTEx 810 SXViewEx9 812 ContinueFrt 813 RealTimeData 850 ChartFrtInfo 851 FrtWrapper 852 StartBlock 853 EndBlock 854 StartObject
855 EndObject 856 CatLab 857 YMult 858 SXViewLink 859 PivotChartBits 85a FrtFontList 862 SheetExt 863 BookExt 864 SXAddl 865 CrErr 866 HFPicture 867 FeatHdr
868 Feat 86a DataLabExt 86b DataLabExtContents 86c CellWatch 871 FeatHdr11 872 Feature11 874 DropDownObjIds 875 ContinueFrt11 876 DConn 877 List12
878 Feature12 879 CondFmt12 87a CF12 87b CFEx 87c XFCRC 87d XFExt 87e AutoFilter12 87f ContinueFrt12 884 MDTInfo 885 MDXStr 886 MDXTuple 887 MDXSet
888 MDXProp 889 MDXKPI 88a MDB 88b PLV 88c Compat12 88d DXF 88e TableStyles 88f TableStyle 890 TableStyleElement 892 StyleExt 893 NamePublish 894 NameCmt
895 SortData 896 Theme 897 GUIDTypeLib 898 FnGrp12 899 NameFnGrp12 89a MTRSettings 89b CompressPictures 89c HeaderFooter 89d CrtLayout12 89e CrtMlFrt
89f CrtMlFrtContinue 8a3 ForceFullCalculation 8a4 ShapePropsStream 8a5 TextPropsStream 8a6 RichTextStream 8a7 CrtLayout12A 1001 Units 1002 Chart
1003 Series 1006 DataFormat 1007 LineFormat 1009 MarkerFormat 100a AreaFormat 100b PieFormat 100c AttachedLabel 100d SeriesText 1014 ChartFormat 1015 Legend
1016 SeriesList 1017 Bar 1018 Line 1019 Pie 101a Area 101b Scatter 101c CrtLine 101d Axis 101e Tick 101f ValueRange 1020 CatSerRange 1021 AxisLine
1022 CrtLink 1024 DefaultText 1025 Text 1026 FontX 1027 ObjectLink 1032 Frame 1033 Begin 1034 End 1035 PlotArea 103a Chart3d 103c PicF 103d DropBar
103e Radar 103f Surf 1040 RadarArea 1041 AxisParent 1043 LegendException 1044 ShtProps 1045 SerToCrt 1046 AxesUsed 1048 SBaseRef 104a SerParent
104b SerAuxTrend 104e IFmtRecord 104f Pos 1050 AlRuns 1051 BRAI 105b SerAuxErrBar 105c ClrtClient 105d SerFmt 105f Chart3DBarShape 1060 Fbi 1061 BopPop
1062 AxcExt 1063 Dat 1064 PlotGrowth 1065 SIIndex 1066 GelFrame 1067 BopPopCustom 1068 Fbi2`;
export const NAMES: ReadonlyMap<number, string> = new Map([...NUMBERS.matchAll(/(\w+) (\w+)/g)].map(([, number, name]) => [Number.parseInt(number!, 16), name!]));

// What goes on with the record before it.
export const MORE: ReadonlySet<string> = new Set(['Continue', 'ContinueFrt', 'ContinueFrt11', 'ContinueFrt12', 'ContinueBigName', 'CrtMlFrtContinue']);
// The rules say nothing of these; the widths of columns (GCW) are something that only Excel 97 writes.
export const UNSAID: ReadonlySet<string> = new Set(['StartBlock', 'EndBlock', 'ChartFrtInfo', 'GCW']);
export const CELLS: ReadonlySet<string> = new Set([
  'Row', 'DBCell', 'EntExU2', 'Formula', 'Array', 'Table', 'ShrFmla', 'String', 'Blank', 'MulBlank', 'RK', 'MulRk', 'BoolErr', 'Number', 'LabelSst', 'Label',
]);

const COMMON = `
SHEETSETTINGS = CalcMode CalcCount CalcRefMode CalcIter CalcDelta CalcSaveRecalc PrintRowCol PrintGrid GridSet Guts DefaultRowHeight WsBool [Sync] [LPr]
  [HorizontalPageBreaks] [VerticalPageBreaks]
PAGESETUP = Header Footer HCenter VCenter [LeftMargin] [RightMargin] [TopMargin] [BottomMargin] [Pls] Setup
PROTECTION = [Protect] [ScenarioProtect] [ObjProtect] [Password]
AUTOFILTER = AutoFilterInfo *(AutoFilter / AutoFilter12) *SortData
OBJECTS = *(MsoDrawing *(TxO / Obj)) [MsoDrawingSelection]
DREF = DConName / DConBin / DConRef
DCON = DCon *DREF
WINDOW = Window2 [PLV] [Scl] [Pane] *Selection
CUSTOMVIEW = UserSViewBegin *Selection [HorizontalPageBreaks] [VerticalPageBreaks] [Header] [Footer] [HCenter] [VCenter] [LeftMargin] [RightMargin]
  [TopMargin] [BottomMargin] [Pls] [Setup] [PrintSize] [HeaderFooter] [AUTOFILTER] UserSViewEnd
FEAT = FeatHdr *Feat
FEATTABLE = FeatHdr11 *((Feature11 / Feature12) *List12 *AutoFilter12 *List12 [SortData])
DBQUERY = DbOrParamQry [1*SXString [DbOrParamQry *(SXString DbOrParamQry)]] *SXString`;

export const GRAMMAR = grammarOf(`${COMMON}
GLOBALS = BOF [WriteProtect] [FilePass] [Template] INTERFACE WriteAccess [FileSharing] CodePage DSF [Excel9File] RRTabId [ObProj] [ObNoMacros] [CodeName]
  [FNGROUPS] *Lbl [OleObjectSize] WinProtect Protect Password Prot4Rev Prot4RevPass 1*Window1 Backup HideObj Date1904 CalcPrecision RefreshAll BookBool
  1*Font 1*Format 16*XF [XFCRC *XFExt] *DXF 1*(Style [StyleExt]) [TABLESTYLES] [Palette] [ClrtClient] *PIVOTCACHE [DOCROUTE] *UserBView UsesELFs
  1*BoundSheet8 *METADATA [MTRSettings] [ForceFullCalculation] Country *SUPBOOK *LBL *RealTimeData [RecalcId] *HFPicture *MsoDrawingGroup [SST] ExtSST
  *WebPub [WOpt] [CrErr] [BookExt] *FeatHdr *DConn [Theme] [CompressPictures] [Compat12] [GUIDTypeLib] EOF
INTERFACE = InterfaceHdr Mms InterfaceEnd
FNGROUPS = BuiltInFnGroupCount *FnGroupName *FnGrp12
TABLESTYLES = TableStyles *(TableStyle *TableStyleElement)
PIVOTCACHE = SXStreamID SXVS [DREF / SXTBL / DBQUERY] *SXAddl
SXTBL = SXTbl *DREF *SxTbpg *(SxTbrgiitm *SXString)
DOCROUTE = DocRoute 1*RecipName
METADATA = MDTInfo / MDXStr / MDXTuple / MDXSet / MDXProp / MDXKPI / MDB
SUPBOOK = SupBook [*ExternName *(XCT *CRN)] [ExternSheet]
LBL = Lbl [NameCmt] [NameFnGrp12] [NamePublish]
WORKSHEET = BOF [Uncalced] Index SHEETSETTINGS PAGESETUP [HeaderFooter] [BkHim] *BigName [PROTECTION] DefColWidth *ColInfo [SCENARIOS] SORTANDFILTER
  Dimensions [Cells] OBJECTS *HFPicture *Note *PIVOTVIEW [DCON] 1*WINDOW *CUSTOMVIEW *2RRSort [DxGCol] *MergeCells [LRng] *QUERYTABLE [PhoneticInfo]
  CONDITIONS *(HLink [HLinkTooltip]) [DVal *Dv] [CodeName] *WebPub *CellWatch [SheetExt] *FEAT *FEATTABLE *HeaderFooter EOF
SCENARIOS = ScenMan *Scenario
SORTANDFILTER = [Sort] [SortData] [FilterMode] [DropDownObjIds] [AUTOFILTER]
PIVOTVIEW = SxView *(Sxvd *SXVI SXVDEx) *2SxIvd [SXPI] *SXDI *SXLI SXEx *(SxSelect PIVOTRULE) *(SxFormat PIVOTRULE [SxDXF]) [PIVOTMORE]
PIVOTRULE = SxRule *(SxFilt [SxItm])
PIVOTMORE = QsiSXTag [DBQUERYEXT] [SXViewEx *SXTH *SXPIEx *SXVDTEx] SXViewEx9 *SXAddl
QUERYTABLE = Qsi DBQUERY QsiSXTag DBQUERYEXT *SXAddl [Qsir *Qsif] [SortData]
DBQUERYEXT = DBQueryExt [ExtString] *4[OleDbConn *ExtString] [TxtQry *ExtString]
CONDITIONS = *(CondFmt 1*3CF / CondFmt12 1*CF12 / CFEx [CF12])
MACROSHEET = BOF [Uncalced] Index [Intl] SHEETSETTINGS PAGESETUP [HeaderFooter] [BkHim] *BigName [PROTECTION] DefColWidth *ColInfo [Sort] [SortData]
  [DropDownObjIds] [AUTOFILTER] Dimensions [Cells] OBJECTS *HFPicture *Note [DCON] 1*WINDOW *CUSTOMVIEW *2RRSort [DxGCol] [PhoneticInfo] [CodeName]
  *CellWatch [SheetExt] *FEAT *HeaderFooter EOF
DIALOGSHEET = BOF [Uncalced] Index SHEETSETTINGS PAGESETUP [HeaderFooter] *BigName [PROTECTION] DefColWidth *ColInfo Dimensions OBJECTS *HFPicture *Note
  1*WINDOW *CUSTOMVIEW [DxGCol] [PhoneticInfo] [CodeName] [SheetExt] *FEAT *HeaderFooter EOF
CHARTSHEET = BOF [WriteProtect] [SheetExt] [WebPub] *HFPicture PAGESETUP PrintSize [HeaderFooter] [BkHim] *Fbi *Fbi2 [ClrtClient] [PROTECTION] [Palette]
  [SXViewLink] [PivotChartBits] [SBaseRef] [MsoDrawingGroup] OBJECTS Units CHARTFORMATS Dimensions *(SIIndex *(Number / BoolErr / Blank / Label))
  *WINDOW *CUSTOMVIEW [CodeName] *CrtMlFrt EOF
CHARTFORMATS = Chart Begin *2FONTLIST Scl PlotGrowth [FRAME] *SERIESFORMAT *SS ShtProps *2DFTTEXT AxesUsed 1*2AXISPARENT [CrtLayout12A] [Dat Begin LD End]
  *ATTACHEDLABEL *CrtMlFrt *([DataLabExt StartObject] ATTACHEDLABEL [EndObject]) [TEXTPROPS] *CrtMlFrt End
FONTLIST = FrtFontList StartObject *(Font [Fbi]) EndObject
AXISPARENT = AxisParent Begin Pos [AXES] 1*4CRT End
AXES = [IVAXIS DVAXIS [SERIESAXIS] / DVAXIS DVAXIS] *3ATTACHEDLABEL [PlotArea FRAME]
IVAXIS = Axis Begin [CatSerRange] AxcExt [CatLab] AXS *CrtMlFrt End
DVAXIS = Axis Begin [ValueRange] [YMult StartObject ATTACHEDLABEL EndObject] AXS *CrtMlFrt End
SERIESAXIS = Axis Begin [CatSerRange] AXS *CrtMlFrt End
CRT = ChartFormat Begin (Bar / Line / (BopPop [BopPopCustom]) / Pie / Area / Scatter / Radar / RadarArea / Surf) CrtLink [SeriesList] [Chart3d] [LD]
  [2DROPBAR] *4(CrtLine LineFormat) *2DFTTEXT [DataLabExtContents] [SS] *4ShapePropsStream *CrtMlFrt End
LD = Legend Begin Pos ATTACHEDLABEL [FRAME] [CrtLayout12] [TEXTPROPS] *CrtMlFrt End
SERIESFORMAT = Series Begin 4AI *SS (SerToCrt / (SerParent (SerAuxTrend / SerAuxErrBar))) *(LegendException [Begin ATTACHEDLABEL [TEXTPROPS] End]) End
FRAME = Frame Begin LineFormat AreaFormat [GELFRAME] [ShapePropsStream] End
AI = BRAI [SeriesText]
ATTACHEDLABEL = Text Begin Pos [FontX] [AlRuns] AI [FRAME] [ObjectLink] [DataLabExtContents] [CrtLayout12] [TEXTPROPS] *CrtMlFrt End
SS = DataFormat Begin [Chart3DBarShape] [LineFormat AreaFormat PieFormat] [SerFmt] [GELFRAME] [MarkerFormat] [AttachedLabel] *2ShapePropsStream *CrtMlFrt End
TEXTPROPS = RichTextStream / TextPropsStream
AXS = [IFmtRecord] [Tick] [FontX] *4(AxisLine LineFormat) [AreaFormat] [GELFRAME] *4ShapePropsStream [TextPropsStream]
DFTTEXT = [DataLabExt StartObject] DefaultText ATTACHEDLABEL [EndObject]
DROPBAR = DropBar Begin LineFormat AreaFormat [GELFRAME] [ShapePropsStream] End
GELFRAME = 1*2GelFrame [Begin PicF End]`);

const LENGTHS = `
0 EOF InterfaceEnd FilterMode Begin End PlotArea
2 CalcCount CalcMode CalcPrecision CalcRefMode CalcIter Protect Password WinProtect Date1904 PrintRowCol PrintGrid PrintSize Backup CodePage DefColWidth
2 CalcSaveRecalc ObjProtect WsBool GridSet HCenter VCenter HideObj DxGCol AutoFilterInfo Mms ScenarioProtect BookBool InterfaceHdr SXStreamID SXVS UsesELFs
2 DSF Prot4Rev RefreshAll Prot4RevPass Units PieFormat AttachedLabel Line Area CrtLine AxisLine DefaultText FontX DropBar Surf SerToCrt AxesUsed SerParent
2 IFmtRecord SerFmt Chart3DBarShape Dat SIIndex
4 DefaultRowHeight Scl Country Frame ShtProps Radar RadarArea
6 Blank Bar Pie Scatter ObjectLink
8 CalcDelta LeftMargin RightMargin TopMargin BottomMargin Guts BoolErr DataFormat CatSerRange SBaseRef PlotGrowth DCon RecalcId
10 Pane RK LabelSst CrtLink Fbi
12 ColInfo Series LineFormat
14 Dimensions Number Chart3d PicF SerAuxErrBar
16 Row BOF PLV Chart AreaFormat
18 Window1 DVal Axis AxisParent AxcExt
20 XF XFCRC MarkerFormat ChartFormat Legend Pos
22 BopPop
28 SerAuxTrend
30 Tick
32 Text
34 Setup
42 ValueRange
112 WriteAccess`;
export const SIZES: ReadonlyMap<string, number> = new Map(LENGTHS.trim().split('\n').flatMap((line) => {
  const [size, ...names] = line.split(' ');
  return names.map((name) => [name, Number(size)] as const);
}));
