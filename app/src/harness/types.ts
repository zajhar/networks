// Canonical diagram format rendered by the harness = what the real app stores (React Flow JSON).
// Every concept compiles its own LLM IR into THIS format.
import type { Node, Edge } from '@xyflow/react';

export type IconKind =
  | 'router' | 'switch' | 'spine' | 'leaf' | 'server' | 'cloud' | 'internet' | 'firewall'
  | 'storage' | 'gpu' | 'service' | 'controller' | 'cdn' | 'user' | 'queue' | 'database';

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'teal' | 'slate' | 'pink';

export type DeviceData = {
  label: string;
  model?: string;        // e.g. "7280R3" from catalog
  sublabel?: string;     // role / count, e.g. "x4" or "Peering edge"
  icon: IconKind;
  tone?: Tone;           // highlight color
  emphasis?: boolean;    // thicker border / glow
  badges?: string[];     // tiny chips e.g. ["VOQ","deep buffer"]
  width?: number; height?: number;
};

export type GroupData = {
  label: string;
  tone?: Tone;
  variant?: 'site' | 'zone' | 'tier' | 'plane' | 'cluster';
  caption?: string;
};

export type NoteData = {
  title?: string;
  lines?: string[];                                    // bullet lines
  table?: { columns: string[]; rows: string[][] };     // BoM etc.
  tone?: Tone;
  anchor?: string;     // copilot annotation: element it was placed next to
};

export type TextData = { text: string; size?: 'sm' | 'md' | 'lg' | 'xl'; tone?: Tone; anchor?: string };

export type LinkKind = 'physical' | 'lag' | 'overlay' | 'flow' | 'mgmt' | 'replication' | 'peering' | 'wan';

export type LinkData = {
  kind?: LinkKind;
  label?: string;
  tone?: Tone;
  width?: number;               // stroke width override
  dashed?: boolean;
  animated?: boolean;
  step?: number;                // flow step number badge
  arrow?: boolean;              // flow: false = no arrowhead (inner segment of a multi-link step)
  path?: 'straight' | 'orthogonal' | 'smooth';
  labelPos?: { x: number; y: number }; // absolute label centre chosen by the engine (else the path midpoint)
  points?: { x: number; y: number }[]; // FULL absolute polyline incl. endpoints (e.g. ELK route). If absent: floating edge between node borders
};

export type DNode =
  | Node<DeviceData, 'device'>
  | Node<GroupData, 'group'>
  | Node<NoteData, 'note'>
  | Node<TextData, 'text'>;
export type DEdge = Edge<LinkData, 'link'>;

export type AppDiagram = {
  meta: { title: string; concept: string; prompt: string; notes?: string };
  nodes: DNode[];
  edges: DEdge[];
};
