// Names that reading and writing share: parts, relationships, and what of each element the model has a place for.
export const DOCUMENT_PART = '/visio/document.xml';

const VISIO = 'http://schemas.microsoft.com/visio/2010/relationships/';
export const relationshipOf = (type: string): string => VISIO + type;
export const typeOf = (name: string): string => `application/vnd.ms-visio.${name}+xml`;
export const THEME_TYPE = 'application/vnd.openxmlformats-officedocument.theme+xml';

// The order that the schema wants of what is in document.xml.
export const DOCUMENT_ORDER = [
  'vis:DocumentSettings', 'vis:Colors', 'vis:FaceNames', 'vis:StyleSheets', 'vis:DocumentSheet', 'vis:EventList', 'vis:HeaderFooter', 'vis:PublishSettings',
] as const;
// Masters that only lead to one in another file. They stand among the masters, and are kept with what else the document says.
export const SHORTCUT = 'vis:MasterShortcut';

export const SETTINGS = {
  lineStyle: 'DefaultLineStyle', fillStyle: 'DefaultFillStyle', textStyle: 'DefaultTextStyle', guideStyle: 'DefaultGuideStyle', topPage: 'TopPage',
} as const;

export const SHAPE_TYPES = { shape: 'Shape', group: 'Group', picture: 'Foreign', guide: 'Guide' } as const;

// Of geometries a sheet has any number, each a section with a number from 0. Formulas count them from 1.
const GEOMETRY = 'Geometry';
export const sectionKey = (name: string, index: number): string => (name === GEOMETRY ? GEOMETRY + (index + 1) : name);
export function sectionName(key: string): { readonly name: string; readonly index?: number } {
  const number = /^Geometry(\d+)$/.exec(key)?.[1];
  return number === undefined ? { name: key } : { name: GEOMETRY, index: Number(number) - 1 };
}
