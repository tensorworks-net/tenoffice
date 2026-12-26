// Who wrote it, when and what about: the old way (the information dictionary) and the new one (XMP).
import type { DocumentProperties } from '../../document/document.ts';
import { escapeText } from '../../package/xml.ts';
import type { ArchiveLevel } from './archive.ts';
import type { PdfDictionary } from './file.ts';

const PRODUCER = 'tenoffice';

export interface Claims {
  readonly archive?: { readonly part: 2 | 3; readonly level: ArchiveLevel }; // PDF/A
  readonly accessible?: boolean;           // PDF/UA-1
}

export function metadata({ title, author, subject, keywords, application, created, modified }: DocumentProperties, { archive, accessible }: Claims = {}): { readonly information: PdfDictionary; readonly xmp: string } {
  const element = (name: string, value: string | undefined, wrap = (text: string) => text): string =>
    (value ? `<${name}>${wrap(escapeText(value))}</${name}>\n` : '');
  const inDefaultLanguage = (text: string) => `<rdf:Alt><rdf:li xml:lang="x-default">${text}</rdf:li></rdf:Alt>`;
  return {
    information: {
      Title: title || undefined, Author: author || undefined, Subject: subject || undefined, Keywords: keywords || undefined,
      Creator: application || undefined, Producer: PRODUCER, CreationDate: pdfDate(created), ModDate: pdfDate(modified),
    },
    xmp: `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"${archive ? ' xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"' : ''}${accessible ? ` xmlns:pdfuaid="${ACCESSIBLE}"` : ''}>
${element('pdfaid:part', archive && String(archive.part))}${element('pdfaid:conformance', archive?.level.toUpperCase())}${element('pdfuaid:part', accessible ? '1' : undefined)}<dc:format>application/pdf</dc:format>
${element('dc:title', title, inDefaultLanguage)}${element('dc:creator', author, (text) => `<rdf:Seq><rdf:li>${text}</rdf:li></rdf:Seq>`)}${element('dc:description', subject, inDefaultLanguage)}${
  element('pdf:Keywords', keywords)}${element('xmp:CreatorTool', application)}${element('xmp:CreateDate', isDate(created) ? created : undefined)}${element('xmp:ModifyDate', isDate(modified) ? modified : undefined)
}<pdf:Producer>${PRODUCER}</pdf:Producer>
</rdf:Description>${archive && accessible ? EXTENSION : ''}</rdf:RDF></x:xmpmeta>
<?xpacket end="r"?>`,
  };
}

// PDF/A knows nothing of PDF/UA and wants to be told what its word means.
const ACCESSIBLE = 'http://www.aiim.org/pdfua/ns/id/';
const EXTENSION = `
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>PDF/UA identification schema</pdfaSchema:schema><pdfaSchema:namespaceURI>${ACCESSIBLE}</pdfaSchema:namespaceURI><pdfaSchema:prefix>pdfuaid</pdfaSchema:prefix>
<pdfaSchema:property><rdf:Seq><rdf:li rdf:parseType="Resource"><pdfaProperty:name>part</pdfaProperty:name><pdfaProperty:valueType>Integer</pdfaProperty:valueType><pdfaProperty:category>internal</pdfaProperty:category><pdfaProperty:description>The part of ISO 14289 that the file follows</pdfaProperty:description></rdf:li></rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas>
</rdf:Description>`;

const isDate = (iso: string | undefined): boolean => iso !== undefined && !Number.isNaN(Date.parse(iso));

export function pdfDate(iso: string | undefined): string | undefined {
  return isDate(iso) ? `D:${new Date(iso!).toISOString().slice(0, 19).replace(/[-:T]/g, '')}Z` : undefined;
}
