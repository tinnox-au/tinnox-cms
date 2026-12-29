// Reads a CloudFormation template of infra/aws for the tests that need its structure and not
// only its text (board card CMS-192): what a resource resolves to for given parameter values,
// whether the template's Rules accept them, and whether an EventBridge pattern matches an event.
// The YAML is parsed by Prettier's YAML plugin, which the repository already has and which
// reads tags; workflow-yaml.ts refuses them. Nothing here talks to AWS, and each function
// refuses by name what it does not read instead of guessing.
import { readFileSync } from 'node:fs';
import * as prettierYaml from 'prettier/plugins/yaml';
import { type Yaml, type YamlMap, isMap, listOf, mapOf } from './workflow-yaml.ts';

/** A node of the tree Prettier's parser returns. */
interface Node {
  type: string;
  tag?: { value: string } | null;
  anchor?: unknown;
  value?: string;
  children?: (Node | null)[];
}

const only = (node: Node): Node | null => node.children?.[0] ?? null;

/** A short tag as the function's full name: `!Ref` is `Ref`, `!Sub` is `Fn::Sub`. */
const functionName = (tag: string): string =>
  tag === '!Ref' || tag === '!Condition' ? tag.slice(1) : `Fn::${tag.slice(1)}`;

function pairs(node: Node): [string, Yaml][] {
  const seen = new Set<string>();
  return (node.children ?? []).map((item) => {
    const [key, value] = item?.children ?? [];
    const name = key ? convert(only(key)) : null;
    if (typeof name !== 'string') throw new Error('a mapping key that is not a plain string');
    if (seen.has(name)) throw new Error(`the key ${name} twice in one mapping`);
    seen.add(name);
    return [name, value ? convert(only(value)) : null];
  });
}

/**
 * The node as a tree of strings, lists and mappings. Every scalar stays a string ('true', '30'),
 * and an empty value or `~` is null. A short tag becomes the one-key mapping CloudFormation
 * reads it as: `!Ref x` is `{ Ref: 'x' }`.
 */
function convert(node: Node | null): Yaml {
  if (node === null) return null;
  if (node.anchor) throw new Error('an anchor: the templates use none');
  let value: Yaml;
  switch (node.type) {
    case 'plain':
      value = node.value === '~' || node.value === 'null' ? null : (node.value ?? null);
      break;
    case 'quoteSingle':
    case 'quoteDouble':
    case 'blockFolded':
    case 'blockLiteral':
      value = node.value ?? '';
      break;
    case 'sequence':
    case 'flowSequence':
      value = (node.children ?? []).map((item) => {
        if (item?.type !== 'sequenceItem' && item?.type !== 'flowSequenceItem') {
          throw new Error(`a ${item?.type ?? 'missing'} node in a sequence`);
        }
        return convert(only(item));
      });
      break;
    case 'mapping':
    case 'flowMapping':
      value = Object.fromEntries(pairs(node));
      break;
    default:
      throw new Error(
        `a ${node.type} node: scripts/lib/cloudformation.test-support.ts does not read it`,
      );
  }
  return node.tag ? { [functionName(node.tag.value)]: value } : value;
}

/** The template at `path`, from the repository's root. */
export function readTemplate(path: string): YamlMap {
  const text = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const root = prettierYaml.parsers.yaml.parse(text, {} as never) as Node;
  const documents = root.children ?? [];
  const body = documents[0]?.children?.[1] ?? null;
  if (documents.length !== 1 || body === null) throw new Error(`${path}: not one YAML document`);
  return mapOf(convert(only(body)));
}

/** The value as the string it must be here. */
export function textOf(value: Yaml | undefined): string {
  if (typeof value !== 'string') throw new Error(`not a string: ${JSON.stringify(value)}`);
  return value;
}

/** What the parameters stand for, the defaults where `given` names none. */
function parameterValues(template: YamlMap, given: Record<string, string>): YamlMap {
  const declared = mapOf(template['Parameters']);
  for (const name of Object.keys(given)) {
    if (!(name in declared)) throw new Error(`the template has no parameter ${name}`);
  }
  const values: YamlMap = {};
  for (const [name, parameter] of Object.entries(declared)) {
    const value = given[name] ?? mapOf(parameter)['Default'];
    if (typeof value === 'string') values[name] = value;
  }
  return values;
}

/** A condition or a rule's function as true or false. `refs` are the values a Ref may name. */
function truth(value: Yaml, refs: YamlMap, conditions: YamlMap): boolean {
  const [name, argument] = Object.entries(mapOf(value))[0] ?? [];
  const parts = listOf(argument);
  const scalar = (part: Yaml | undefined): Yaml => {
    const ref = isMap(part) ? part['Ref'] : undefined;
    if (ref === undefined) return part ?? null;
    if (typeof ref !== 'string' || !(ref in refs)) {
      throw new Error(`a Ref with no value here: ${JSON.stringify(ref)}`);
    }
    return refs[ref] ?? null;
  };
  const takes = { 'Fn::Not': 1, 'Fn::Equals': 2, 'Fn::Contains': 2 }[name ?? ''];
  if (takes !== undefined && parts.length !== takes) {
    throw new Error(`${name ?? ''} with ${parts.length} arguments`);
  }
  switch (name ?? '') {
    case 'Fn::Equals':
      return scalar(parts[0]) === scalar(parts[1]);
    case 'Fn::Not':
      return !truth(parts[0] ?? null, refs, conditions);
    case 'Fn::Or':
      return parts.some((part) => truth(part, refs, conditions));
    case 'Fn::And':
      return parts.every((part) => truth(part, refs, conditions));
    case 'Fn::Contains':
      return listOf(parts[0]).includes(scalar(parts[1]));
    case 'Condition':
      return truth(conditions[textOf(argument)] ?? null, refs, conditions);
    default:
      throw new Error(`not a condition this reads: ${JSON.stringify(value)}`);
  }
}

const NO_VALUE = Symbol('AWS::NoValue');

/** `value` with each Fn::If decided and each Ref to a parameter replaced by its value. */
function settle(
  value: Yaml,
  parameters: YamlMap,
  conditions: Record<string, boolean>,
): Yaml | typeof NO_VALUE {
  if (Array.isArray(value)) {
    return value
      .map((item) => settle(item, parameters, conditions))
      .filter((item): item is Yaml => item !== NO_VALUE);
  }
  if (!isMap(value)) return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === 'Fn::If') {
    const parts = listOf(value['Fn::If']);
    if (parts.length !== 3) throw new Error(`Fn::If with ${parts.length} arguments`);
    const [name, yes, no] = parts;
    const holds = conditions[textOf(name)];
    if (holds === undefined) throw new Error(`Fn::If names no condition: ${textOf(name)}`);
    return settle((holds ? yes : no) ?? null, parameters, conditions);
  }
  if (keys.length === 1 && keys[0] === 'Ref') {
    const ref = textOf(value['Ref']);
    if (ref === 'AWS::NoValue') return NO_VALUE;
    return ref in parameters ? (parameters[ref] ?? null) : value;
  }
  const settled: YamlMap = {};
  for (const [key, inner] of Object.entries(value)) {
    const result = settle(inner, parameters, conditions);
    if (result !== NO_VALUE) settled[key] = result;
  }
  return settled;
}

/**
 * The template's resources as CloudFormation would read them for these parameter values: a
 * resource whose Condition is false is gone, each Fn::If is decided, a property that is
 * AWS::NoValue is gone, and a Ref to a parameter is its value. Every other function (Fn::Sub,
 * Fn::GetAtt, a Ref to a resource) stays as written.
 */
export function resolveResources(template: YamlMap, given: Record<string, string> = {}): YamlMap {
  const parameters = parameterValues(template, given);
  const written = mapOf(template['Conditions']);
  const conditions: Record<string, boolean> = {};
  for (const name of Object.keys(written)) {
    conditions[name] = truth(written[name] ?? null, parameters, written);
  }
  const resources: YamlMap = {};
  for (const [name, resource] of Object.entries(mapOf(template['Resources']))) {
    const condition = mapOf(resource)['Condition'];
    if (typeof condition === 'string' && conditions[condition] === undefined) {
      throw new Error(`${name} names no condition: ${condition}`);
    }
    if (typeof condition === 'string' && !conditions[condition]) continue;
    const settled = settle(resource, parameters, conditions);
    if (settled !== NO_VALUE) resources[name] = settled;
  }
  return resources;
}

/**
 * The AssertDescription of each assertion in the template's Rules that is false for these
 * parameter values in this Region: empty when CloudFormation would take them.
 */
export function refusals(
  template: YamlMap,
  given: Record<string, string>,
  region = 'ap-southeast-2',
): string[] {
  const refs: YamlMap = { ...parameterValues(template, given), 'AWS::Region': region };
  const refused: string[] = [];
  for (const rule of Object.values(mapOf(template['Rules']))) {
    const when = mapOf(rule)['RuleCondition'];
    if (when !== undefined && !truth(when, refs, {})) continue;
    for (const assertion of listOf(mapOf(rule)['Assertions'])) {
      if (!truth(mapOf(assertion)['Assert'] ?? null, refs, {})) {
        refused.push(textOf(mapOf(assertion)['AssertDescription']));
      }
    }
  }
  return refused;
}

/**
 * Whether an EventBridge event pattern matches an event, for the part of the pattern language
 * the templates use: a list of strings matches a field that equals one of them, or a list in
 * the event that holds one of them; a mapping matches field by field, through lists of objects
 * in the event too; `$or` matches when one of its patterns does. Anything else is refused.
 */
export function matchesPattern(pattern: Yaml, event: unknown): boolean {
  if (Array.isArray(pattern)) {
    if (!pattern.every((item) => typeof item === 'string')) {
      throw new Error(`a pattern value that is not a string: ${JSON.stringify(pattern)}`);
    }
    const found = Array.isArray(event) ? event : [event];
    return found.some((item) => typeof item === 'string' && pattern.includes(item));
  }
  if (!isMap(pattern)) throw new Error(`not a pattern: ${JSON.stringify(pattern)}`);
  if (Array.isArray(event)) return event.some((item) => matchesPattern(pattern, item));
  if (typeof event !== 'object' || event === null) return false;
  const fields = event as Record<string, unknown>;
  return Object.entries(pattern).every(([key, inner]) =>
    key === '$or'
      ? listOf(inner).some((choice) => matchesPattern(choice, fields))
      : key in fields && matchesPattern(inner, fields[key]),
  );
}
