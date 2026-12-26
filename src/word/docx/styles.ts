// Styles: w:styles (§17.7).
import { setEntry } from '../../core/entries.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { WORD_DEFAULTS } from '../defaults.ts';
import type { Settings, Style, StyleCondition, TableCondition, WordDocument } from '../model.ts';
import { childProps, readCharacter, writeCharacter } from './character.ts';
import { flag, ignored, isOn, property, readProps, text, value, words, writeChildren, type Codec, type Codecs, type Mutable } from './codec.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';
import { readParagraphProps, writeParagraphProps } from './paragraph.ts';
import { NO_SPACES } from './spacing.ts';
import { readCellProps, readRowProps, readTableProps, writeCellProps, writeRowProps, writeTableProps } from './table-props.ts';
import { integer } from './values.ts';

const CONDITIONS = words<TableCondition>({
  wholeTable: 'whole', firstRow: 'firstRow', lastRow: 'lastRow', firstCol: 'firstColumn', lastCol: 'lastColumn', band1Vert: 'oddColumns', band2Vert: 'evenColumns',
  band1Horz: 'oddRows', band2Horz: 'evenRows', neCell: 'northEast', nwCell: 'northWest', seCell: 'southEast', swCell: 'southWest',
});

const LOOKS: Codecs<Style> = {
  'w:pPr': property('paragraph', readParagraphProps, (props, _, context) => writeParagraphProps(props, undefined, context)),
  'w:rPr': property('character', readCharacter, (props, _, context) => writeCharacter(props, context)),
  'w:tblPr': property('table', readTableProps, (props, _, context) => writeTableProps(props, context)),
  'w:trPr': property('row', readRowProps, (props, _, context) => writeRowProps(props, context)),
  'w:tcPr': property('cell', readCellProps, (props, _, context) => writeCellProps(props, context)),
};

const nothing = ignored as Codec<Style>;
const STYLE: Codecs<Style> = {
  'w:name': text('name'),
  'w:aliases': text('aliases'),
  'w:basedOn': text('basedOn'),
  'w:next': text('next'),
  'w:link': text('linked'),
  'w:autoRedefine': null,
  'w:hidden': null,
  'w:uiPriority': value('priority', integer, Number),
  'w:semiHidden': flag('hidden'),
  'w:unhideWhenUsed': flag('unhideWhenUsed'),
  'w:qFormat': flag('quick'),
  'w:locked': flag('locked'),
  'w:personal': null,
  'w:personalCompose': null,
  'w:personalReply': null,
  'w:rsid': nothing,
  '*': null,
  ...LOOKS,
  'w:tblStylePr': nothing, // below
};

export function readStyles(root: XmlElement | undefined, context: ReadContext): Pick<WordDocument, 'styles' | 'defaults'> & Pick<Settings, 'latentStyles'> {
  const styles: Record<string, Style> = {}, defaults = child(root, 'w:docDefaults'), text = child(defaults, 'w:rPrDefault'), paragraphs = child(defaults, 'w:pPrDefault'), latent = child(root, 'w:latentStyles');
  for (const element of elements(root, 'w:style')) {
    const { 'w:styleId': id, 'w:type': type = 'paragraph', 'w:default': standard, 'w:customStyle': custom } = element.attributes;
    const below = context.spaces.of(child(element, 'w:basedOn')?.attributes['w:val']);
    const props = readProps<Partial<Style>>(element, STYLE as Codecs<Partial<Style>>, { ...context, below }), name = props.name ?? id ?? '';
    const conditions: Partial<Record<TableCondition, StyleCondition>> = {};
    for (const condition of elements(element, 'w:tblStylePr')) {
      const kind = CONDITIONS.read(condition.attributes['w:type']);
      if (kind) conditions[kind] = readProps<Style>(condition, LOOKS, { ...context, below: context.spaces.of(id) });
    }
    setEntry(styles, id ?? name.replaceAll(' ', ''), {
      ...props, name,
      type: type === 'numbering' ? 'list' : type === 'character' || type === 'table' ? type : 'paragraph',
      ...(standard !== undefined && isOn(standard) && { default: true }), ...(custom !== undefined && isOn(custom) && { custom: true }),
      ...(Object.keys(conditions).length && { conditions }),
    });
  }
  return {
    styles,
    // Where a file leaves out one of the two Word has its own; what an empty one leaves out is as the standard has it (asked with 13 files).
    defaults: {
      character: text ? childProps(text, context) : WORD_DEFAULTS.character,
      paragraph: paragraphs ? readParagraphProps(child(paragraphs, 'w:pPr'), { ...context, below: NO_SPACES }) : WORD_DEFAULTS.paragraph,
    },
    ...(latent && { latentStyles: keepRaw(latent, context) }),
  };
}
export function writeStyles({ styles, defaults, settings }: WordDocument, context: WriteContext): XmlElement {
  return xml('w:styles', null,
    xml('w:docDefaults', null,
      xml('w:rPrDefault', null, writeCharacter(defaults.character, context)), xml('w:pPrDefault', null, writeParagraphProps(defaults.paragraph, undefined, context))),
    settings.latentStyles && restoreRaw(settings.latentStyles, context),
    Object.entries(styles).map(([id, style]) => {
      const { type, default: standard, custom, conditions = {} } = style;
      return xml('w:style', { 'w:type': type === 'list' ? 'numbering' : type, 'w:default': standard, 'w:customStyle': custom, 'w:styleId': id },
        writeChildren(style, STYLE, { ...context, basedOn: style.basedOn }, CONDITIONS.entries.flatMap(([word, kind]) => {
          const condition = conditions[kind] as Mutable<Style> | undefined;
          return condition ? [xml('w:tblStylePr', { 'w:type': word }, writeChildren(condition, LOOKS, context))] : [];
        })));
    }));
}
