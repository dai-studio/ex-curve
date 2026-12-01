// src/agent/tools/commands.ts
// W4 · Commands and document: every command in the registry (src/app/commands.ts) is
// agent-callable unless it is marked agent: false (file pickers, clipboard, dialogs, theme).
import type { AgentContext, AgentTool } from '../types';
import type { Command } from '../../app/commands';
import { InputError } from '../schema';
import { summary } from '../util';

const agentCommands = ({ state }: AgentContext): Command[] =>
  state.commands.filter((c) => c.agent !== false && (c.available?.() ?? true));

export const listCommands: AgentTool = {
  name: 'list_commands',
  title: 'List commands',
  description: 'Curve menu commands an agent can run with curve_run_command (id, label, enabled now). Commands act on the current selection; select elements with curve_select first.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  noDocument: true,
  run(_input, ctx) {
    return { commands: agentCommands(ctx).map((c) => ({ id: c.id, label: c.label, enabled: c.enabled?.() ?? true })) };
  },
};

export const runCommand: AgentTool<{ id: string }> = {
  name: 'run_command',
  title: 'Run command',
  description: 'Run a Curve menu command by id (see curve_list_commands), e.g. undo, redo, fit, select-all, toggle-snap. Commands act on the current selection. One undo step for commands that edit.',
  inputSchema: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', minLength: 1, maxLength: 64 } } },
  mutates: true,
  run({ id }, ctx) {
    const cmd = agentCommands(ctx).find((c) => c.id === id);
    if (!cmd) throw new InputError(`No command "${id}" available to agents; call curve_list_commands`);
    if (cmd.enabled && !cmd.enabled()) throw new InputError(`"${cmd.label}" is not available right now (check the selection)`);
    void cmd.run();
    return { ran: cmd.id, label: cmd.label, selection: ctx.editor.selection.map((el) => summary(ctx.editor, el)) };
  },
};

export const newDocument: AgentTool<{ width: number; height: number; name?: string; discardChanges: boolean }> = {
  name: 'new_document',
  title: 'New document',
  description: 'Replace the open document with a blank one of width × height user units (px). Refuses when there are unsaved changes unless discardChanges is true; the browser may ask the user to confirm.',
  inputSchema: {
    type: 'object', required: ['width', 'height'], additionalProperties: false,
    properties: {
      width: { type: 'number', minimum: 1, maximum: 100_000 },
      height: { type: 'number', minimum: 1, maximum: 100_000 },
      name: { type: 'string', maxLength: 200, pattern: '^[^/\\\\]+$' },
      discardChanges: { type: 'boolean', default: false },
    },
  },
  annotations: { consequentialHint: true },
  noDocument: true,
  run({ width, height, name, discardChanges }, { editor, handle }) {
    if (editor.isDirty && !discardChanges) throw new InputError('The open document has unsaved changes. Ask the user, then call again with discardChanges: true.');
    handle.newDocument(width, height, name ? (name.toLowerCase().endsWith('.svg') ? name : `${name}.svg`) : undefined);
    return { width, height, name: name ?? 'Untitled.svg' };
  },
};

export const COMMAND_TOOLS = [listCommands, runCommand, newDocument];
