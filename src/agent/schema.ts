// src/agent/schema.ts
// A small JSON Schema validator for tool input. WebMCP does not validate arguments against
// inputSchema or apply defaults, so the bridge does both before a tool runs (flow "Validate input").
// Supports the subset Curve's schemas use: type, properties, required, additionalProperties: false,
// enum, const, items, minItems/maxItems, minimum/maximum, minLength/maxLength, pattern, default,
// anyOf and $ref to #/$defs/<name> (recursive element specs). Depth and size limits for recursive
// input are enforced by the builder (build.ts LIMITS).

export interface JSONSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null' | ('object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null')[];
  description?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  additionalProperties?: boolean | JSONSchema;
  enum?: readonly unknown[];
  const?: unknown;
  items?: JSONSchema;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  default?: unknown;
  anyOf?: JSONSchema[];
  $ref?: string;
  $defs?: Record<string, JSONSchema>;
  examples?: unknown[];
}

export class InputError extends Error {}

const typeOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;

function matchesType(v: unknown, t: string): boolean {
  const a = typeOf(v);
  return a === t || (t === 'number' && a === 'integer');
}

/** Validate `value` against `schema`; returns the value with defaults applied, or throws InputError. */
export function validate(schema: JSONSchema, value: unknown, root: JSONSchema = schema, path = 'input'): unknown {
  if (schema.$ref) {
    const name = schema.$ref.replace(/^#\/\$defs\//, '');
    const target = root.$defs?.[name];
    if (!target) throw new Error(`Unknown schema reference ${schema.$ref}`);
    return validate(target, value, root, path);
  }
  if (value === undefined && schema.default !== undefined) value = structuredClone(schema.default);
  if (schema.anyOf) {
    const errors: string[] = [];
    for (const s of schema.anyOf) {
      try { return validate(s, value, root, path); } catch (e) { errors.push((e as Error).message); }
    }
    throw new InputError(`${path} doesn't match any allowed form: ${errors.join(' | ')}`);
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) throw new InputError(`${path} must be ${types.join(' or ')}, got ${typeOf(value)}`);
  }
  if (schema.const !== undefined && value !== schema.const) throw new InputError(`${path} must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) {
    const opts = schema.enum.length > 12 ? `one of ${schema.enum.length} allowed values` : schema.enum.map((x) => JSON.stringify(x)).join(', ');
    throw new InputError(`${path} must be ${opts}; got ${JSON.stringify(value)}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) throw new InputError(`${path} must not be empty`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new InputError(`${path} is too long (max ${schema.maxLength} characters)`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) throw new InputError(`${path} has an invalid format`);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new InputError(`${path} must be a finite number`);
    if (schema.minimum !== undefined && value < schema.minimum) throw new InputError(`${path} must be ≥ ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) throw new InputError(`${path} must be ≤ ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) throw new InputError(`${path} needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw new InputError(`${path} has too many items (max ${schema.maxItems})`);
    if (schema.items) value = value.map((v, i) => validate(schema.items!, v, root, `${path}[${i}]`));
  }
  if (typeOf(value) === 'object') {
    const obj = { ...(value as Record<string, unknown>) };
    const props = schema.properties ?? {};
    for (const k of schema.required ?? []) if (obj[k] === undefined) throw new InputError(`${path}.${k} is required`);
    for (const [k, v] of Object.entries(obj)) {
      if (props[k]) obj[k] = validate(props[k], v, root, `${path}.${k}`);
      else if (schema.additionalProperties === false) throw new InputError(`${path}.${k} is not a known field (allowed: ${Object.keys(props).join(', ')})`);
      else if (typeof schema.additionalProperties === 'object') obj[k] = validate(schema.additionalProperties, v, root, `${path}.${k}`);
    }
    for (const [k, s] of Object.entries(props)) {
      if (obj[k] === undefined && s.default !== undefined) obj[k] = structuredClone(s.default);
    }
    value = obj;
  }
  return value;
}
