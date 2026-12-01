// src/agent/webmcp.ts
// WebMCP bridge (design: "WebMCP bridge"). Registers Curve's tools with document.modelContext
// when the browser supports it, routes every call through one path (validate → resolve → apply
// through the Editor as ONE undo step → show on canvas → JSON result) and unregisters on stop.
import type { AgentContext, AgentTool, ModelContext } from './types';
import { InputError, validate, type JSONSchema } from './schema';
import { READ_TOOLS } from './tools/read';
import { CREATE_TOOLS } from './tools/create';
import { EDIT_TOOLS } from './tools/edit';
import { COMMAND_TOOLS } from './tools/commands';
import type { CurveWebMcpOptions } from '../embed';

export const AGENT_TOOLS: AgentTool[] = [...READ_TOOLS, ...CREATE_TOOLS, ...EDIT_TOOLS, ...COMMAND_TOOLS];

export function modelContext(): ModelContext | null {
  const mc = typeof document !== 'undefined' ? document.modelContext : undefined;
  return mc && typeof mc.registerTool === 'function' ? mc : null;
}

/** Descriptions mention other tools as curve_<name>; follow a custom prefix. */
const withPrefix = (text: string, prefix: string) => (prefix === 'curve_' ? text : text.replace(/\bcurve_(\w+)/g, `${prefix}$1`));

/** Run one tool call: the single path every WebMCP execute goes through. */
export function runTool(tool: AgentTool, rawInput: unknown, ctx: AgentContext): unknown {
  const { state, editor } = ctx;
  let input = rawInput ?? {};
  if (typeof input === 'string') {
    // Older Chrome builds pass JSON-stringified arguments.
    try { input = JSON.parse(input); } catch { throw new Error('Input must be a JSON object'); }
  }
  state.agentActivity = tool.title;
  try {
    const args = validate(tool.inputSchema, input, tool.inputSchema);
    if (!tool.noDocument && !editor.doc) throw new InputError('No document is open. Call curve_new_document first.');
    const result = tool.mutates
      ? editor.transaction(`Agent: ${tool.title}`, () => tool.run(args, ctx))
      : tool.run(args, ctx);
    if (tool.mutates) state.status = `Agent: ${tool.title}`;
    return JSON.parse(JSON.stringify(result ?? { ok: true }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (tool.mutates) state.status = `Agent: ${tool.title} failed — ${msg}`;
    // InputErrors are for the agent to fix; anything else is a Curve bug worth logging.
    if (!(err instanceof InputError)) console.error(`[Curve WebMCP] ${tool.name}`, err);
    throw new Error(msg);
  } finally {
    state.agentActivity = null;
    state.refresh();
  }
}

/**
 * Register every Curve tool. Returns a function that unregisters them all (aborts the signal).
 * A no-op when the browser has no WebMCP.
 */
export function registerCurveTools(ctx: AgentContext, opts: CurveWebMcpOptions = {}): () => void {
  const mc = modelContext();
  if (!mc) return () => {};
  const prefix = opts.prefix ?? 'curve_';
  const ac = new AbortController();
  for (const tool of AGENT_TOOLS) {
    const schema: JSONSchema = tool.inputSchema;
    try {
      const r = mc.registerTool(
        {
          name: `${prefix}${tool.name}`,
          title: tool.title,
          description: withPrefix(tool.description, prefix),
          inputSchema: schema,
          annotations: { ...tool.annotations },
          execute: (input) => runTool(tool, input, ctx),
        },
        { signal: ac.signal, ...(opts.exposedTo?.length ? { exposedTo: opts.exposedTo } : {}) },
      );
      if (r && typeof (r as Promise<void>).catch === 'function') {
        (r as Promise<void>).catch((err) => { if (!ac.signal.aborted) console.warn(`[Curve WebMCP] couldn't register ${tool.name}:`, err); });
      }
    } catch (err) {
      console.warn(`[Curve WebMCP] couldn't register ${tool.name}:`, err);
    }
  }
  return () => ac.abort();
}
