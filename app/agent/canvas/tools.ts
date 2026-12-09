// The copilot's tools (AI SDK `tool()` + zod). Design choices (see README "Tool design"):
//  - small single-purpose tools with FLAT input objects: Vertex function calling uses an OpenAPI subset without unions
//    or records (google-vertex docs, "Schema Limitations": structured outputs are required for tool calling), so every
//    tool has one object of optional scalars / string arrays, and enums are plain string enums;
//  - one tool call = one atomic, validated, individually rolled-back canvas change = one approval decision;
//  - relational placement only (anchor + side, group, row), never coordinates;
//  - concise results: change lines + quality-gate line, errors with guidance instead of exceptions.
import { tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { CanvasSession } from './session';
import { addAnnotation, addLink, addNode, applyIrOpsDraft, arrangeGroups, createGroup, editPanelRow, extendSite, moveNodes, removeElements, setFlow, tidyEngine, updateGroup, updateLink, updateNodes, LINK_KINDS, RELATIONS, ROLE_ICONS, SIDES, type Ctx, type UpdateNodesIn } from './ops';
import { xon } from './config';
import { EDIT_OP_NAMES, llmOpsSchema } from '../ops';
import { checkDesign, findElements, getElement, layoutReport, tracePath } from './reads';
import { OpError } from './irtext';
import type { AgentModels } from '../model';
import { generateDiagram } from '../pipeline';
import { compose } from '../compose';
import { RunContext } from '../model';
import { renderIR } from '../../src/copilot/irdoc';

/** bulk edits touching more than this many elements need the user's approval */
export const BULK_LIMIT = 5;

const side = z.enum(SIDES).optional().describe('placement relative to anchor: right | left | below | above (default right)');
const ids = (what: string) => z.array(z.string()).min(1).max(40).describe(what);
const read = <T,>(f: () => T | Promise<T>) => async () => { try { return await f(); } catch (e) { if (e instanceof OpError) return `error: ${e.message}`; throw e; } };

export type ToolDeps = { models?: () => AgentModels; mockPipeline?: boolean; staleApprovals?: boolean };

export function canvasTools(s: CanvasSession, deps: ToolDeps = {}) {
  const ctx = (): Ctx => ({ catalog: s.catalog });
  // approval-gated tools re-validate an APPROVED call against the current canvas (session.staleApproval)
  const stale = (o: { toolCallId?: string }, list?: string[]) => { const e = deps.staleApprovals === false ? undefined : s.staleApproval(o.toolCallId, list); return e ? { ok: false as const, stale: true as const, error: e } : undefined; };
  const all = {
    // ---------------------------------------------------------------- read (no canvas change)
    find_elements: tool({
      description: 'Search the canvas: nodes, groups, links, flows, panels, annotations. Filter by free text (id, label, model, role, badge), kind and/or group. Use it when the snapshot is collapsed or you need exact ids.',
      inputSchema: z.object({ query: z.string().optional(), kind: z.enum(['node', 'group', 'link', 'flow', 'panel', 'note', 'text']).optional(), group: z.string().optional().describe('only inside this group id'), limit: z.number().int().min(1).max(80).optional() }),
      execute: async i => read(() => findElements(s.model(), i))(),
    }),
    get_element: tool({
      description: 'Details of one element: for a node its links, catalog facts for its model (ports, series, buffer), flows and risks; for a group its children and outside links; for a link both ends; for a panel its rows.',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => read(() => getElement(s.model(), id, s.catalog))(),
    }),
    trace_path: tool({
      description: 'Shortest linked path between two nodes/groups (management links ignored). Use for "explain this flow" or reachability questions.',
      inputSchema: z.object({ from: z.string(), to: z.string() }),
      execute: async ({ from, to }) => read(() => tracePath(s.model(), from, to))(),
    }),
    check_design: tool({
      description: 'Code-computed design facts: single points of failure (non-redundant articulation nodes), BoM vs drawn device counts, unlinked nodes, engine notes, layout gate counts. Use before answering SPOF / BoM / consistency questions.',
      inputSchema: z.object({}),
      execute: async () => read(() => checkDesign(s.model()))(),
    }),
    layout_report: tool({
      description: 'Text geometry report of the current layout (empty regions, cramped gaps, links through boxes, crossings by group pair) plus an ASCII occupancy map. Only for layout questions or before a tidy.',
      inputSchema: z.object({}),
      execute: async () => read(() => layoutReport(s.state))(),
    }),

    // ---------------------------------------------------------------- granular writes
    add_node: tool({
      description: 'Add ONE device/service node. Place it relationally: group (+ row) and/or anchor + side. On engine docs `row` is a tier id (e.g. spine, leaf, svc) and redundant=true adds an MLAG/HA pair. Model = catalog SKU (fuzzy-matched in code).',
      inputSchema: z.object({
        label: z.string().min(1).max(40),
        model: z.string().optional().describe('catalog SKU, e.g. 7280R3'),
        role: z.enum(ROLE_ICONS as unknown as [string, ...string[]]).optional().describe('icon / role'),
        group: z.string().optional().describe('target group id'),
        row: z.string().optional().describe('engine docs: tier id of the row; plain docs: ignored'),
        anchor: z.string().optional().describe('existing node to place next to'),
        side,
        redundant: z.boolean().optional().describe('add as a redundant pair (2 boxes + peer link)'),
        count: z.number().int().min(2).max(100000).optional().describe('representative of N instances (xN)'),
        sublabel: z.string().max(26).optional(),
        badges: z.array(z.string().max(14)).max(3).optional(),
      }),
      execute: async i => s.write('add_node', d => addNode(d, i, ctx())),
    }),
    update_nodes: tool({
      description: `Change label / model / role / sublabel / badges / tone / count of one or more nodes (same values for all). More than ${BULK_LIMIT} ids needs user approval.`,
      inputSchema: z.object({
        ids: ids('node ids'), label: z.string().max(40).optional(), model: z.string().optional(),
        role: z.enum(ROLE_ICONS as unknown as [string, ...string[]]).optional(), sublabel: z.string().max(26).optional(),
        badges: z.array(z.string().max(14)).max(3).optional(), tone: z.enum(['neutral', 'slate', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink']).optional(),
        count: z.number().int().min(2).max(100000).optional(),
        ...(xon('tools2') ? { redundant: z.boolean().optional().describe('true = make it an MLAG/HA pair, false = a single box') } : {}),
      }),
      execute: async (i, o) => stale(o, i.ids) ?? s.write('update_nodes', d => updateNodes(d, i as UpdateNodesIn, ctx())),
    }),
    add_link: tool({
      description: 'Connect two nodes (or a node and a group) with one link. kind: physical | lag | overlay | mgmt | replication | wan | peering. Routing is done in code.',
      inputSchema: z.object({ from: z.string(), to: z.string(), kind: z.enum(LINK_KINDS).optional(), label: z.string().max(22).optional().describe('e.g. speed "2x100G"') }),
      execute: async i => s.write('add_link', d => addLink(d, i)),
    }),
    update_link: tool({
      description: 'Change one link: kind, label (speed) or an endpoint. Link ids are in the snapshot LINKS section.',
      inputSchema: z.object({ id: z.string(), kind: z.enum(LINK_KINDS).optional(), label: z.string().max(22).optional(), from: z.string().optional(), to: z.string().optional() }),
      execute: async i => s.write('update_link', d => updateLink(d, i)),
    }),
    add_annotation: tool({
      description: 'Add a free text label (kind=text) or a sticky note (kind=note) next to an element (anchor + side) or in a free area chosen by code; or add a row to a side panel (kind=panel_row, e.g. BoM row via cells, risk/notes bullet via text).',
      inputSchema: z.object({
        kind: z.enum(['text', 'note', 'panel_row']), text: z.string().min(1).max(400),
        anchor: z.string().optional(), side, title: z.string().max(40).optional().describe('note title'),
        panel: z.string().optional().describe('panel_row: panel id (e.g. panel:bom, panel:risks) or kind'),
        cells: z.array(z.string()).max(8).optional().describe('panel_row for table panels: one value per column'),
      }),
      execute: async i => s.write('add_annotation', d => addAnnotation(d, i)),
    }),
    create_group: tool({
      description: 'Create a group. parent=<group> + members on one row: a cluster inside that group. anchor=<group> + side: a NEW top-level group next to that group, members are moved into it. Members only (no parent, no anchor): they are wrapped in place as a sub-group of their current group.',
      inputSchema: z.object({ label: z.string().min(1).max(40), members: z.array(z.string()).max(30).optional(), parent: z.string().optional(), anchor: z.string().optional().describe('existing group to place it next to'), side, tone: z.string().optional() }),
      execute: async i => s.write('create_group', d => createGroup(d, i)),
    }),
    update_group: tool({
      description: 'Rename a group and/or change its tone.',
      inputSchema: z.object({ id: z.string(), label: z.string().max(40).optional(), tone: z.enum(['neutral', 'slate', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink']).optional() }),
      execute: async i => s.write('update_group', d => updateGroup(d, i)),
    }),
    move_nodes: tool({
      description: `Move nodes into another group / row, or reorder within a row (anchor = neighbour, side left|right). Ids may change when a node changes group on engine docs (result lists new ids). More than ${BULK_LIMIT} ids needs approval.`,
      inputSchema: z.object({ ids: ids('node or cluster ids'), group: z.string().optional(), row: z.string().optional(), anchor: z.string().optional(), side }),
      execute: async (i, o) => stale(o, i.ids) ?? s.write('move_nodes', d => moveNodes(d, i)),
    }),
    arrange_groups: tool({
      description: 'Move a group relative to another group: left_of | right_of | above | below | swap | same_row. Other groups shift to make room; links are re-routed.',
      inputSchema: z.object({ group: z.string(), relation: z.enum(RELATIONS), target: z.string() }),
      execute: async i => s.write('arrange_groups', d => arrangeGroups(d, i)),
    }),
    remove_elements: tool({
      description: 'DESTRUCTIVE: remove nodes, groups (with contents), links, flows, panels or annotations. Always needs user approval; attached links are removed too. Only remove what the user asked for.',
      inputSchema: z.object({ ids: ids('ids to remove'), reason: z.string().max(120).describe('one line shown to the user in the approval prompt') }),
      execute: async ({ ids: list }, o) => stale(o, list) ?? s.write('remove_elements', d => removeElements(d, list)),
    }),

    // ---------------------------------------------------------------- bigger actions
    tidy_layout: tool({
      description: 'Re-layout the whole canvas or one group (scope) with the engine / code layout; user pins (drags) are kept unless resetPins. compose=true adds one LLM composition pass on engine docs (slower).',
      inputSchema: z.object({ scope: z.string().optional(), resetPins: z.boolean().optional(), compose: z.boolean().optional() }),
      execute: async (i, o) => stale(o) ?? s.write('tidy_layout', async d => {
        await tidyEngine(d, i);
        if (i.compose && d.state.ir && deps.models) {
          const ctxr = new RunContext();
          const gen: LanguageModel = deps.models().generate;
          const r = await compose(d.state.ir, { model: gen, ctx: ctxr });
          if (!r.accepted) { d.warnings.push('composition pass rejected (a quality gate got worse): engine layout kept'); return; }
          const moves = Object.fromEntries(Object.entries(r.delta.items ?? {}).filter(([, v]) => typeof v.x === 'number' && typeof v.y === 'number').map(([k, v]) => [k, { x: v.x!, y: v.y! }]));
          const pins = { ...moves, ...(d.state.pins ?? {}) };
          const out = await renderIR(d.state.ir, pins, d.state.doc);
          d.state = { doc: out.doc, ir: d.state.ir, pins: out.pins }; d.changes.push(`Composition pass moved ${Object.keys(moves).length} element(s) (user pins win)`);
        }
      }, { allowWorse: false }),
    }),
    generate_diagram: tool({
      description: 'Generate a NEW diagram from a description with the full pipeline (plan, engine layout, routing, BoM/risks panels). Replaces the canvas: needs approval when the canvas is not empty.',
      inputSchema: z.object({ prompt: z.string().min(10).max(2000) }),
      execute: async ({ prompt }, o) => stale(o) ?? s.write('generate_diagram', async d => {
        const models = deps.models?.(); if (!models) throw new OpError('generation models are not configured on this server');
        const r = await generateDiagram(prompt, { models, coverage: true, compose: false });
        d.state = { doc: r.reactFlowDoc, ir: r.ir };
        const devices = r.reactFlowDoc.nodes.filter((n: { type?: string }) => n.type === 'device').length;
        d.changes.push(`Generated "${r.reactFlowDoc.meta?.title}": ${devices} devices, ${r.reactFlowDoc.edges.length} edges; gates ${r.gates.pass ? 'pass' : r.gates.failures.join(', ')}`);
        if (deps.mockPipeline) d.warnings.push('mock mode: the generator replays a stored answer (P1 Open Connect), the prompt is ignored');
      }, { allowWorse: true }),
    }),
    extend_site: tool({
      description: 'Copy a top-level group with its rows and internal links as a new group (e.g. "add a third PoP like PoP 1"), placed next to the source; links to outside nodes are copied too unless copyExternalLinks=false.',
      inputSchema: z.object({ source: z.string(), label: z.string().min(1).max(40), side, copyExternalLinks: z.boolean().optional() }),
      execute: async i => s.write('extend_site', d => extendSite(d, i)),
    }),
  };
  // ---------------------------------------------------------------- round 9 experiment tools (config.ts xon)
  const extra = {
    set_flow: tool({
      description: 'Create a traffic flow, or replace the hops of an existing one (same id). hops = node ids in path order; consecutive hops should be linked (gaps are reported).',
      inputSchema: z.object({ id: z.string().optional().describe('existing flow id to replace, e.g. flow:upload; omit to create'), label: z.string().min(1).max(60), hops: z.array(z.string()).min(2).max(16), tone: z.string().optional() }),
      execute: async i => s.write('set_flow', d => setFlow(d, i)),
    }),
    edit_panel_row: tool({
      description: 'Replace or remove ONE row of a side panel (BoM row, risk, note), found by a unique piece of its text. Table panels (BoM): cells = one value per column. Add rows with add_annotation kind=panel_row.',
      inputSchema: z.object({ panel: z.string().describe('e.g. panel:bom'), match: z.string().min(2), action: z.enum(['replace', 'remove']), cells: z.array(z.string()).max(8).optional(), text: z.string().max(200).optional() }),
      execute: async i => s.write('edit_panel_row', d => editPanelRow(d, i)),
    }),
  };
  const irTool = {
    edit_ir: tool({
      description: 'Change the diagram by editing its source text (the IR shown in <canvas>): a batch of line ops applied together, all or nothing. Ops: add_site, add_row, add_link, add_flow, add_panel_row, replace_line {match, text}, delete_line {match}. `match` = a unique piece of the line to change.',
      inputSchema: llmOpsSchema(EDIT_OP_NAMES),
      execute: async ({ ops }) => s.write('edit_ir', d => applyIrOpsDraft(d, ops)),
    }),
  };
  if (xon('irops')) return { get_element: all.get_element, check_design: all.check_design, trace_path: all.trace_path, ...irTool } as unknown as typeof all & typeof extra & typeof irTool;
  const base: Record<string, unknown> = { ...all, ...(xon('tools2') ? extra : {}) };
  if (xon('lean')) for (const k of ['trace_path', 'layout_report', 'create_group', 'update_group', 'arrange_groups', 'tidy_layout', 'generate_diagram', 'find_elements']) delete base[k];
  return base as typeof all & typeof extra & typeof irTool;
}
export type CanvasTools = ReturnType<typeof canvasTools>;

/** Human-in-the-loop policy (AI SDK `toolApproval`): destructive or bulk changes wait for the user. */
export function approvalPolicy(s: CanvasSession) {
  return {
    edit_ir: ({ ops }: { ops: { op: string; match?: string }[] }) => (ops.some(o => o.op === 'delete_line') ? { type: 'user-approval' as const, reason: `Delete ${ops.filter(o => o.op === 'delete_line').length} line(s): ${ops.filter(o => o.op === 'delete_line').map(o => o.match).join(', ').slice(0, 200)}` } : undefined),
    remove_elements: ({ ids: list, reason }: { ids: string[]; reason: string }) => ({ type: 'user-approval' as const, reason: `Remove ${list.length} element(s): ${list.slice(0, 8).join(', ')}${list.length > 8 ? '…' : ''} — ${reason}` }),
    update_nodes: ({ ids: list }: { ids: string[] }) => (list.length > BULK_LIMIT ? { type: 'user-approval' as const, reason: `Bulk update of ${list.length} nodes` } : undefined),
    move_nodes: ({ ids: list }: { ids: string[] }) => (list.length > BULK_LIMIT ? { type: 'user-approval' as const, reason: `Bulk move of ${list.length} nodes` } : undefined),
    generate_diagram: () => (s.isEmpty ? undefined : { type: 'user-approval' as const, reason: 'Generating a new diagram replaces the current canvas (undo restores it)' }),
    tidy_layout: ({ resetPins }: { resetPins?: boolean }) => (resetPins && Object.keys(s.state.pins ?? {}).length ? { type: 'user-approval' as const, reason: 'Re-layout that discards your manual positions' } : undefined),
  };
}
