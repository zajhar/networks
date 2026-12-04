import type { IconKind } from './types';
// Minimal stroke icons (24x24) so the harness has no external assets.
const P: Record<IconKind, string> = {
  router: 'M4 12h16M12 4v16M7 7l-3 5 3 5M17 7l3 5-3 5',
  switch: 'M3 9h14l-3-3M21 15H7l3 3',
  spine: 'M3 9h14l-3-3M21 15H7l3 3M12 3v2M12 19v2',
  leaf: 'M3 9h14l-3-3M21 15H7l3 3',
  server: 'M5 4h14v6H5zM5 14h14v6H5zM8 7h.01M8 17h.01',
  cloud: 'M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 9.5 4.25 4.25 0 0 0 7 18z',
  internet: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  firewall: 'M4 5h16v14H4zM4 10h16M4 15h16M9 5v5M15 10v5M9 15v4',
  storage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
  gpu: 'M4 7h16v10H4zM8 7V4M12 7V4M16 7V4M8 20v-3M12 20v-3M16 20v-3M9 10h6v4H9z',
  service: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  controller: 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7zM9 12l2 2 4-4',
  cdn: 'M12 2v4M12 18v4M2 12h4M18 12h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  queue: 'M4 6h16M4 12h16M4 18h10',
};
export function Icon({ kind, color, size = 22 }: { kind: IconKind; color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[kind] ?? P.service} />
    </svg>
  );
}
