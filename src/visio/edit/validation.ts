// The rules and the results of Check Diagram are stored separately. In particular,
// ignoring a rule hides its issues without changing which issues were individually ignored.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { child, elements, isElement, textContent, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import type { VisioDocument } from '../model.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import { nothing } from './context.ts';
import { indexesOf, setIndex, targetId, withoutIssues } from './parts.ts';

export interface ValidationRule {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly ignored: boolean;
  readonly target: 'shape' | 'page' | 'document';
  readonly filter: string;
  readonly test: string;
}

export interface ValidationRuleSet {
  readonly id: string;
  readonly name: string;
  readonly universalName: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly hidden: boolean;
  readonly rules: readonly ValidationRule[];
}

export interface ValidationIssue {
  readonly id: string;
  readonly ruleSet?: string;
  readonly rule?: string;
  readonly page?: string;                  // absent for a document issue
  readonly shape?: string;                 // absent for a document or page issue
  readonly ignored: boolean;               // the issue's own flag
  readonly visible: boolean;               // takes the rule and ShowIgnored into account
}

export interface SavedValidation {
  readonly lastValidated?: string;         // local time as stored by Visio
  readonly showIgnored: boolean;
  readonly ruleSets: readonly ValidationRuleSet[];
  readonly issues: readonly ValidationIssue[];
}

const yes = (value: string | undefined): boolean => value === '1' || value === 'true';
const enabled = (value: string | undefined): boolean => value === undefined || yes(value);
const expression = (node: XmlElement | undefined): string => node?.attributes['FormulaU'] ?? (node && textContent(node)) ?? '';

function ruleSetOf(set: XmlElement): ValidationRuleSet {
  const { ID = '', NameU, Name, Enabled, Description = '' } = set.attributes;
  return {
    id: ID, name: Name ?? NameU ?? '', universalName: NameU ?? Name ?? '', description: Description,
    enabled: enabled(Enabled), hidden: yes(child(set, 'vis:RuleSetFlags')?.attributes['Hidden']),
    rules: elements(set, 'vis:Rule').map((rule) => {
      const { ID: id = '', NameU: name = '', Category: category = '', Description: description = '', Ignored, RuleTarget } = rule.attributes;
      return { id, name, category, description, ignored: yes(Ignored), target: RuleTarget === '2' ? 'document' : RuleTarget === '1' ? 'page' : 'shape',
        filter: expression(child(rule, 'vis:RuleFilter')), test: expression(child(rule, 'vis:RuleTest')) };
    }),
  };
}

export function validationSource(drawing: VisioDocument): { readonly root: XmlElement; readonly path: string } | undefined {
  for (const part of indexesOf(drawing.kept, 'validation')) if (part.root.name === 'vis:Validation') return part;
  return undefined;
}

const results = new WeakMap<XmlElement, WeakRef<SavedValidation>>();

/** Inspect the saved validation results, including hidden issues. No formulas are run. */
export function validationIn(drawing: VisioDocument): SavedValidation | undefined {
  const source = validationSource(drawing);
  if (!source) return undefined;
  const { root } = source, known = results.get(root)?.deref();
  if (known) return known;
  const properties = child(root, 'vis:ValidationProperties')?.attributes;
  const lastValidated = properties?.['LastValidated'], showIgnored = yes(properties?.['ShowIgnored']);
  const ruleSets = elements(child(root, 'vis:RuleSets'), 'vis:RuleSet').map(ruleSetOf);
  const ignoredRules = new Map(ruleSets.map((set) => [set.id, new Set(set.rules.filter(({ ignored }) => ignored).map(({ id }) => id))]));
  const issues = elements(child(root, 'vis:Issues'), 'vis:Issue').map((issue): ValidationIssue => {
    const target = child(issue, 'vis:IssueTarget')?.attributes, info = child(issue, 'vis:RuleInfo')?.attributes;
    const page = targetId(target?.['PageID']), shape = page && targetId(target?.['ShapeID']);
    const ruleSet = info?.['RuleSetID'], rule = info?.['RuleID'], ignored = yes(issue.attributes['Ignored']);
    const visible = showIgnored || !(ignored || (ruleSet && rule && ignoredRules.get(ruleSet)?.has(rule)));
    return { id: issue.attributes['ID'] ?? '', ...(ruleSet && { ruleSet }), ...(rule && { rule }), ...(page && { page }), ...(shape && { shape }), ignored, visible };
  });
  for (const set of ruleSets) {
    set.rules.forEach(Object.freeze);
    Object.freeze(set.rules);
    Object.freeze(set);
  }
  issues.forEach(Object.freeze);
  const result = Object.freeze({ ...(lastValidated && { lastValidated }), showIgnored, ruleSets: Object.freeze(ruleSets), issues: Object.freeze(issues) });
  results.set(root, new WeakRef(result));
  return result;
}

export type ValidationChange =
  | { readonly showIgnored: boolean }
  | { readonly issue: string; readonly ignored: boolean }
  | { readonly ruleSet: string; readonly rule: string; readonly ignored: boolean }
  | { readonly ruleSet: string; readonly enabled: boolean };

function save<S>(drawing: VisioDocument, selection: S, source: ReturnType<typeof validationSource>, root: XmlElement): Edit<S> {
  if (source?.root === root) return nothing(selection);
  const draft = new Draft(drawing);
  if (source) setIndex(draft, source.path, root);
  else {
    const path = '/visio/validation.xml', { kept } = drawing;
    if (kept && (kept.format !== 'vsdx' || Object.hasOwn(kept.parts, path) || Object.values(kept.parts).some((file) => file.from?.type === 'validation')))
      throw new RangeError('The existing validation data cannot be edited');
    const from = { source: DOCUMENT_PART, id: 'rIdvalidation', type: 'validation', uri: relationshipOf('validation') };
    const part = { from, type: typeOf('validation'), data: new TextEncoder().encode(writeXml(root, { prefix: 'vis' })) };
    if (kept) draft.set(['kept', 'parts', path], part);
    else draft.set(['kept'], { format: 'vsdx', parts: { [path]: part } });
  }
  return { ops: draft.ops, selection };
}

const empty = (): XmlElement => xml('vis:Validation', null, xml('vis:ValidationProperties', { ShowIgnored: false }));

// Build a lookup only for a list being edited. Rule numbers are local to their set.
function lookup() {
  const tables = new Map<XmlElement, Map<string, XmlElement | undefined>>();
  return (list: XmlElement | undefined, name: string, id: string): XmlElement => {
    let table = list && tables.get(list);
    if (list && !table) {
      tables.set(list, table = new Map());
      for (const item of elements(list, name)) {
        const key = item.attributes['ID'];
        if (key) table.set(key, table.has(key) ? undefined : item);
      }
    }
    const target = table?.get(id);
    if (!target) throw new RangeError(`No unique validation ${name.slice(4)} ${id}`);
    return target;
  };
}

function flag(node: XmlElement, name: 'Enabled' | 'Ignored' | 'ShowIgnored', value: boolean): XmlElement {
  if ((name === 'Enabled' ? enabled : yes)(node.attributes[name]) === value) return node;
  const attributes = { ...node.attributes };
  if (name === 'ShowIgnored' || value !== (name === 'Enabled')) attributes[name] = value ? '1' : '0';
  else delete attributes[name];
  return { ...node, attributes };
}

/** Apply a batch of visibility, ignore and enabled flags without rechecking the drawing. */
export function updateValidation<S>(drawing: VisioDocument, selection: S, changes: readonly ValidationChange[]): Edit<S> {
  if (!changes.length) return nothing(selection);
  const source = validationSource(drawing), root = source?.root ?? empty(), lookupIn = lookup(), replacements = new Map<XmlElement, XmlElement>();
  const issues = child(root, 'vis:Issues'), sets = child(root, 'vis:RuleSets');
  let show: boolean | undefined;
  for (const change of changes) {
    if ('showIgnored' in change) show = change.showIgnored;
    else if ('issue' in change) {
      const issue = lookupIn(issues, 'vis:Issue', change.issue);
      replacements.set(issue, flag(issue, 'Ignored', change.ignored));
    } else {
      const set = lookupIn(sets, 'vis:RuleSet', change.ruleSet);
      if ('rule' in change) {
        const rule = lookupIn(set, 'vis:Rule', change.rule);
        replacements.set(rule, flag(rule, 'Ignored', change.ignored));
      } else replacements.set(set, flag(set, 'Enabled', change.enabled));
    }
  }
  const properties = child(root, 'vis:ValidationProperties');
  if (show !== undefined && properties) replacements.set(properties, flag(properties, 'ShowIgnored', show));
  const replace = (node: XmlElement): XmlElement => {
    const next = replacements.get(node) ?? node;
    if (node !== root && node !== issues && node !== sets && node.name !== 'vis:RuleSet') return next;
    const children = node.children.map((one) => isElement(one) ? replace(one) : one);
    return children.some((one, i) => one !== node.children[i]) ? { ...next, children } : next;
  };
  const next = replace(root);
  if (!properties && show) return save(drawing, selection, source, { ...next, children: [xml('vis:ValidationProperties', { ShowIgnored: true }), ...next.children] });
  if (next === root) return nothing(selection);
  return save(drawing, selection, source, next);
}

// A copied set brings its rule definitions. Ignored flags and existing issues belong
// to the document being checked. Restrict copied XML to the Visio rule vocabulary.
function copied(set: ValidationRuleSet, id: string, name?: string): XmlElement {
  const universal = name ?? set.universalName, local = name ?? set.name;
  return xml('vis:RuleSet', {
    ID: id, NameU: universal, Name: local === universal ? undefined : local, Description: set.description || undefined, Enabled: set.enabled ? undefined : false,
  }, xml('vis:RuleSetFlags', { Hidden: set.hidden || undefined }), set.rules.map((rule) => xml('vis:Rule', {
    ID: rule.id, NameU: rule.name, Category: rule.category || undefined, Description: rule.description || undefined,
    RuleTarget: rule.target === 'document' ? 2 : rule.target === 'page' ? 1 : undefined,
  }, xml('vis:RuleFilter', null, rule.filter), xml('vis:RuleTest', null, rule.test))));
}

/** Visio's AddCopy. A matching universal name replaces the destination set and retires its old issues. */
export function copyValidationRuleSet<S>(drawing: VisioDocument, selection: S, from: VisioDocument, id: string, name?: string): Edit<S> & { readonly id: string } {
  const original = lookup()(child(validationSource(from)?.root, 'vis:RuleSets'), 'vis:RuleSet', id), set = ruleSetOf(original);
  const universal = name ?? set.universalName;
  if (!universal.trim()) throw new RangeError('A validation rule set needs a name');
  const source = validationSource(drawing), root = source?.root ?? empty(), sets = child(root, 'vis:RuleSets');
  const removed = new Set<string>(), used = new Set<string>();
  let last = 0;
  for (const { attributes } of elements(sets, 'vis:RuleSet')) {
    const { ID, Name, NameU } = attributes;
    if (!ID) continue;
    if (used.has(ID)) throw new RangeError(`Duplicate validation rule set ${ID}`);
    used.add(ID);
    if (Number.isSafeInteger(Number(ID)) && Number(ID) < 0xffffffff) last = Math.max(last, Number(ID));
    if ((NameU ?? Name)?.toUpperCase() === universal.toUpperCase()) removed.add(ID);
  }
  // Issue records refer to sets by number, so never recycle the replaced set's ID.
  do last = last >= 0xfffffffe ? 1 : last + 1; while (used.has(String(last)));
  const number = String(last), copy = copied(set, number, name);
  const children = sets?.children.filter((one) => !isElement(one) || one.name !== 'vis:RuleSet' || !removed.has(one.attributes['ID'] ?? '')) ?? [];
  const list = sets ? { ...sets, children: [...children, copy] } : xml('vis:RuleSets', null, copy);
  const nodes = root.children.slice(), issues = child(root, 'vis:Issues');
  if (sets) nodes[nodes.indexOf(sets)] = list;
  else nodes.splice(issues ? nodes.indexOf(issues) : nodes.length, 0, list);
  const next = { ...root, children: nodes };
  const result = removed.size ? withoutIssues(next, (issue) => removed.has(child(issue, 'vis:RuleInfo')?.attributes['RuleSetID'] ?? '')) : next;
  return { ...save(drawing, selection, source, result), id: number };
}
