// The numbers of the records in a .ppt file (MS-PPT 2.13.24) that are read or written here, by their names there, and
// others of its numbers that both directions need.
export const T = {
  Document: 1000, DocumentAtom: 1001, EndDocument: 1002, Slide: 1006, SlideAtom: 1007, Notes: 1008, NotesAtom: 1009, Environment: 1010,
  SlidePersistAtom: 1011, MainMaster: 1016, SlideShowSlideInfoAtom: 1017, SlideViewInfo: 1018, GuideAtom: 1019, SlideViewInfoAtom: 1022, VbaInfo: 1023, VbaInfoAtom: 1024,
  SlideShowDocInfoAtom: 1025, ExObjList: 1033, ExObjListAtom: 1034, DrawingGroup: 1035, Drawing: 1036, GridSpacing: 1037,
  RoundTripTheme: 1038, RoundTripColorMapping: 1039, NamedShows: 1040, NamedShow: 1041, NamedShowSlides: 1042,
  RoundTripOriginalMasterId: 1052, RoundTripCompositeMasterId: 1053, RoundTripLayout: 1054, RoundTripShapeId: 1055, RoundTripFooterPlaceholder: 1056,
  RoundTripLayoutId: 1058, RoundTripTextStyles: 1059, RoundTripFooterDefaults: 1060, RoundTripDocFlags: 1061, RoundTripNotesTextStyles: 1063, RoundTripTableStyles: 1064,
  List: 2000, FontCollection: 2005, FontCollection10: 2006, SoundCollection: 2020, SoundCollectionAtom: 2021, Sound: 2022, SoundData: 2023,
  ColorScheme: 2032, BlipCollection: 2040, BlipEntity: 2041, RoundTripNewPlaceholder: 3037, ExObjRef: 3009, ShapeFlags: 3035, Placeholder: 3011,
  OutlineTextRef: 3998, TextHeader: 3999, TextChars: 4000, StyleTextProp: 4001, MasterTextProp: 4002, TextMasterStyle: 4003, TextCharDefaults: 4004,
  TextParagraphDefaults: 4005, TextRuler: 4006, TextBookmark: 4007, TextBytes: 4008, TextSpecialInfoDefaults: 4009, TextSpecialInfo: 4010, DefaultRuler: 4011,
  StyleTextProp9: 4012, TextMasterStyle9: 4013, OutlineTextProps9: 4014, OutlineTextHeader: 4015, TextDefaults9: 4016, StyleTextProp10: 4017,
  TextMasterStyle10: 4018, OutlineTextProps10: 4019, TextDefaults10: 4020, FontEntity: 4023, FontData: 4024, String: 4026, Metafile: 4033, ExOleObj: 4035,
  Kinsoku: 4040, Handout: 4041, ExOleEmbed: 4044, ExOleEmbedAtom: 4045, ExOleLink: 4046, ExOleLinkAtom: 4049, KinsokuAtom: 4050, ExHyperlinkAtom: 4051,
  ExHyperlink: 4055, SlideNumberMark: 4056, HeadersFooters: 4057, HeadersFootersAtom: 4058, TextInteractive: 4063, ExHyperlink9: 4068, Recolor: 4071,
  ExControl: 4078, SlideListWithText: 4080, AnimationInfoAtom: 4081, Interactive: 4082, InteractiveAtom: 4083, UserEdit: 4085, CurrentUser: 4086,
  DateTimeMark: 4087, GenericDateMark: 4088, HeaderMark: 4089, FooterMark: 4090, ExControlAtom: 4091, ExMedia: 4100, ExVideo: 4101, ExAviMovie: 4102, ExMciMovie: 4103,
  ExMidi: 4109, ExCdAudio: 4110, ExWavEmbedded: 4111, ExWavLink: 4112, ExOleObjStg: 4113, ExCdAudioAtom: 4114, ExWavEmbeddedAtom: 4115, AnimationInfo: 4116, RtfDateTimeMark: 4117,
  ExHyperlinkFlags: 4120, ProgTags: 5000, ProgStringTag: 5001, ProgBinaryTag: 5002, BinaryTagData: 5003, PersistDirectory: 6002,
  VisualPage: 11009, VisualShape: 11003, HashCode: 11008, BuildList: 11010, Build: 11011, ChartBuild: 11012, ChartBuildAtom: 11013, DiagramBuild: 11014,
  DiagramBuildAtom: 11015, ParaBuild: 11016, ParaBuildAtom: 11017, LevelInfo: 11018, RoundTripAnimation: 11019, RoundTripAnimationHash: 11021,
  Comment: 12000, CommentAtom: 12001, CommentIndex: 12004, CommentIndexAtom: 12005, SlideFlags10: 12010, SlideTime10: 12011, CryptSession: 12052,
} as const;

// What a text is (TextTypeEnum): which style of the master it takes.
export const TEXT = { title: 0, body: 1, notes: 2, other: 4, centerBody: 5, centerTitle: 6, halfBody: 7, quarterBody: 8 } as const;

// Lengths are in master units, 576 to an inch.
export const UNITS = 8;
export const points = (units: number): number => units / UNITS;
export const units = (length: number): number => Math.round(length * UNITS);

// The colors of a scheme by their number in it.
export const SCHEME = ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'hlink', 'folHlink'] as const;
