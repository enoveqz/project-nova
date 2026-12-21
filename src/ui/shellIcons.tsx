// Icons of the app shell (sidebar, top bar). Same grid and stroke as icons.tsx.
import type { SVGProps } from 'react';

const P = {
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  sidebar: 'M4 5h16v14H4zM9.5 5v14',
  panelLeft: 'M4 5h16v14H4zM9 5v14',
  panelRight: 'M4 5h16v14H4zM15 5v14',
  chat: 'M5 5h14v10H10l-4 4v-4H5z',
  compose: 'M12 5H6v13h13v-6M17.5 4.5l2 2L12 14l-3 1 1-3z',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  folder: 'M3.5 6.5h6l2 2h9v10h-17z',
  folderPlus: 'M3.5 6.5h6l2 2h9v10h-17zM12 11.5v4M10 13.5h4',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  move: 'M3.5 6.5h6l2 2h9v10h-17zM10 13.5h5M13 11.5l2 2-2 2',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  chevron: 'M9 6l6 6-6 6',
  canvas: 'M4 5h16v14H4zM8 15l3-4 2 2.5 3-4',
  check: 'M5 12l5 5 9-10',
  collapseRight: 'M4 5h16v14H4zM15 5v14M8.5 9.5L11 12l-2.5 2.5',
  collapseLeft: 'M4 5h16v14H4zM9 5v14M15.5 9.5L13 12l2.5 2.5',
} as const;

export type ShellIconName = keyof typeof P;

export function SIcon({ name, size = 16, ...rest }: { name: ShellIconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      <path d={P[name]} />
    </svg>
  );
}
