// Markdown as HTML, which is what its specification says it means. Written the way that the specification writes it.
import { parseBlocks, type Node, type Reference } from './blocks.ts';
import { escapeText, formula, harmless, nameOf, parseInlines, readLabel, readTarget, readTitle, unescape } from './inlines.ts';

export interface MarkdownOptions {
  readonly github?: boolean;               // with tables, notes, strikethrough, tasks and plain addresses. That is usual
  readonly math?: boolean;                 // with formulas in LaTeX, `$x^2$` and `$$x^2$$`, as Pandoc writes them: <span class="math inline">\(x^2\)</span>
}

export function markdownToHtml(source: string, { github = true, math = false }: MarkdownOptions = {}): string {
  const references = new Map<string, Reference>(), document = parseBlocks(source.replace(/^\ufeff/, ''), { github, math }, (text) => takeReferences(text, references));
  return new HtmlWriter({ github, math }, references, document).write();
}

class HtmlWriter {
  readonly #github: boolean;
  readonly #math: boolean;
  readonly #references: ReadonlyMap<string, Reference>;
  readonly #document: Node;
  readonly #notes = new Map<string, Node>();
  readonly #called = new Map<string, number>(); // the notes in their order, and how often they were called

  constructor({ github, math }: Required<MarkdownOptions>, references: ReadonlyMap<string, Reference>, document: Node) {
    [this.#github, this.#math, this.#references, this.#document] = [github, math, references, document];
    const collect = (node: Node): void => { if (node.type === 'note' && !this.#notes.has(nameOf(node.name!))) this.#notes.set(nameOf(node.name!), node); node.children.forEach(collect); };
    if (github) collect(document);
  }

  write(): string {
    const text = this.#blocks(this.#document.children, false);
    if (!this.#called.size) return text;
    let items = '';
    for (const [name] of this.#called) { // more are called on the way
      const id = encodeURIComponent(name.toLowerCase()), back = `<a href="#fnref-${id}" class="footnote-backref" data-footnote-backref>↩</a>`, content = this.#blocks(this.#notes.get(name)!.children, false);
      items += `<li id="fn-${id}">\n${content.endsWith('</p>\n') ? `${content.slice(0, -5)} ${back}</p>\n` : `${content}${back}\n`}</li>\n`;
    }
    return `${text}<section class="footnotes" data-footnotes>\n<ol>\n${items}</ol>\n</section>\n`;
  }

  #note(name: string): string | undefined {
    const key = nameOf(name);
    if (!this.#notes.has(key)) return undefined;
    const times = (this.#called.get(key) ?? 0) + 1, id = encodeURIComponent(key.toLowerCase());
    this.#called.set(key, times);
    return `<sup class="footnote-ref"><a href="#fn-${id}" id="fnref-${id}${times > 1 ? `-${times}` : ''}" data-footnote-ref>${[...this.#called.keys()].indexOf(key) + 1}</a></sup>`;
  }

  #inline(text: string): string { return parseInlines(text, { github: this.#github, math: this.#math, references: this.#references, note: (name) => this.#note(name) }); }

  #blocks(nodes: readonly Node[], isTight: boolean): string { return nodes.map((node) => this.#block(node, isTight)).join(''); }

  #block(node: Node, isTight: boolean): string {
    const { type, text, children } = node;
    switch (type) {
      case 'paragraph': return isTight ? this.#inline(text) : `<p>${this.#inline(text)}</p>\n`;
      case 'heading': return `<h${node.level}>${this.#inline(text)}</h${node.level}>\n`;
      case 'rule': return '<hr />\n';
      case 'html': return `${this.#github ? harmless(text) : text}\n`;
      case 'math': return `<p>${formula(text, true)}</p>\n`;
      case 'code': { const language = unescape(/^\S*/.exec(node.info ?? '')![0]); return this.#math && language === 'math' ? `<p>${formula(text, true)}</p>\n` : `<pre><code${language ? ` class="language-${escapeText(language)}"` : ''}>${escapeText(text)}</code></pre>\n`; }
      case 'quote': return `<blockquote>\n${this.#blocks(children, false)}</blockquote>\n`;
      case 'list': {
        const { start } = node.list!, tag = start === undefined ? 'ul' : 'ol';
        return `<${tag}${start !== undefined && start !== 1 ? ` start="${start}"` : ''}>\n${children.map((item) => this.#item(item, node.tight ?? true)).join('')}</${tag}>\n`;
      }
      case 'table': return this.#table(node);
      default: return ''; // notes come at the end
    }
  }

  // Each block of an item begins a line, but for the text of a tight one.
  #item({ children }: Node, isTight: boolean): string {
    let inner = '';
    const [first] = children, task = this.#github && first?.type === 'paragraph' ? /^\[([ xX])\](?=\s)/.exec(first.text)?.[1] : undefined;
    if (task !== undefined) first!.text = first!.text.slice(3);
    for (const node of children) {
      if (node.type === 'nothing' || node.type === 'note') continue;
      const isText = isTight && node.type === 'paragraph', box = node === first && task !== undefined ? `<input type="checkbox"${task === ' ' ? '' : ' checked=""'} disabled="" /> ` : '';
      const written = isText ? box + this.#inline(node.text).trimStart() : box ? `<p>${box}${this.#inline(node.text).trimStart()}</p>\n` : this.#block(node, isTight);
      inner += isText ? (inner && !inner.endsWith('\n') ? '\n' : '') + written : (inner.endsWith('\n') ? '' : '\n') + written;
    }
    return `<li>${inner}</li>\n`;
  }

  #table({ rows = [], aligns = [] }: Node): string {
    const row = (cells: readonly string[], tag: 'th' | 'td'): string => `<tr>\n${cells.map((cell, i) => `<${tag}${aligns[i] ? ` align="${aligns[i]}"` : ''}>${this.#inline(cell)}</${tag}>\n`).join('')}</tr>\n`, [head = [], ...body] = rows;
    return `<table>\n<thead>\n${row(head, 'th')}</thead>\n${body.length ? `<tbody>\n${body.map((cells) => row(cells, 'td')).join('')}</tbody>\n` : ''}</table>\n`;
  }
}

// '[name]: url "title"' at the start of a paragraph. The first of a name counts.
function takeReferences(text: string, references: Map<string, Reference>): string {
  let rest = text;
  while (rest.startsWith('[')) {
    const label = readLabel(rest, 0);
    if (!label?.value.trim() || rest[label.end] !== ':') break;
    const spaces = /[ \t]*(?:\n[ \t]*)?/y, skip = (from: number): number => { spaces.lastIndex = from; spaces.exec(rest); return spaces.lastIndex; }, isLineEnd = (from: number): number | undefined => { const end = /[ \t]*(?:\n|$)/y; end.lastIndex = from; return end.exec(rest) ? end.lastIndex : undefined; };
    const url = readTarget(rest, skip(label.end + 1));
    if (!url) break;
    const from = skip(url.end), title = from > url.end ? readTitle(rest, from) : undefined, whole = title && isLineEnd(title.end), end = whole ?? isLineEnd(url.end);
    if (end === undefined) break;
    const name = nameOf(label.value);
    if (!references.has(name)) references.set(name, { url: url.value, ...(whole !== undefined && title && { title: title.value }) });
    rest = rest.slice(end);
  }
  return rest;
}
