// src/agent/types.ts
// WebMCP typings for the subset Curve uses (document.modelContext.registerTool), pinned here so
// API churn breaks the build in one place. Spec: https://webmachinelearning.github.io/webmcp/
import type { AppState } from '../app/state.svelte';
import type { CurveHandle } from '../embed';
import type { Editor } from '../engine/editor/editor';
import type { JSONSchema } from './schema';

export interface ModelContextToolAnnotations {
  readOnlyHint?: boolean;
  untrustedContentHint?: boolean;
  consequentialHint?: boolean;
  debugging?: boolean;
}

export interface ModelContextTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  annotations?: ModelContextToolAnnotations;
  execute(input: unknown, options?: { signal?: AbortSignal }): unknown | Promise<unknown>;
}

export interface ModelContextRegisterToolOptions {
  signal?: AbortSignal;
  exposedTo?: string[];
}

export interface ModelContext {
  registerTool(tool: ModelContextTool, options?: ModelContextRegisterToolOptions): Promise<void> | void;
}

declare global {
  interface Document {
    /** WebMCP (Chrome origin trial / flag). Absent in other browsers. */
    readonly modelContext?: ModelContext;
  }
}

/** What a Curve tool can reach. */
export interface AgentContext {
  state: AppState;
  editor: Editor;
  handle: CurveHandle;
}

/** One Curve tool (design: "AgentTool"); the bridge turns it into a WebMCP tool. */
export interface AgentTool<I = any> {
  /** snake_case, without the curve_ prefix. */
  name: string;
  title: string;
  description: string;
  inputSchema: JSONSchema;
  annotations?: ModelContextToolAnnotations;
  /** Changes the document: runs inside one undo step labelled "Agent: <title>". */
  mutates?: boolean;
  /** Works without an open document (default false). */
  noDocument?: boolean;
  run(input: I, ctx: AgentContext): unknown;
}
