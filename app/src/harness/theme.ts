import type { Tone, LinkKind } from './types';

export const TONES: Record<Tone, { fg: string; bg: string; border: string; soft: string }> = {
  neutral: { fg: '#1f2937', bg: '#ffffff', border: '#cbd5e1', soft: '#f8fafc' },
  slate:   { fg: '#334155', bg: '#f1f5f9', border: '#94a3b8', soft: '#f8fafc' },
  blue:    { fg: '#1d4ed8', bg: '#eff6ff', border: '#93c5fd', soft: '#f5f9ff' },
  green:   { fg: '#15803d', bg: '#f0fdf4', border: '#86efac', soft: '#f6fef9' },
  amber:   { fg: '#b45309', bg: '#fffbeb', border: '#fcd34d', soft: '#fffdf5' },
  red:     { fg: '#b91c1c', bg: '#fef2f2', border: '#fca5a5', soft: '#fff8f8' },
  purple:  { fg: '#7e22ce', bg: '#faf5ff', border: '#d8b4fe', soft: '#fcf9ff' },
  teal:    { fg: '#0f766e', bg: '#f0fdfa', border: '#5eead4', soft: '#f5fefc' },
  pink:    { fg: '#be185d', bg: '#fdf2f8', border: '#f9a8d4', soft: '#fff7fb' },
};

export const LINK_STYLE: Record<LinkKind, { color: string; width: number; dash?: string }> = {
  physical:    { color: '#64748b', width: 1.5 },
  lag:         { color: '#334155', width: 3 },
  overlay:     { color: '#7c3aed', width: 1.5, dash: '6 4' },
  flow:        { color: '#ea580c', width: 2.5 },
  mgmt:        { color: '#94a3b8', width: 1, dash: '2 4' },
  replication: { color: '#0d9488', width: 2, dash: '8 4' },
  peering:     { color: '#2563eb', width: 2 },
  wan:         { color: '#475569', width: 2, dash: '10 5' },
};

export const DEVICE_SIZE = { w: 150, h: 64 };
