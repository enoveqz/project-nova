// Minimal line icon set (original, 24×24 grid, 1.6px stroke).
import type { SVGProps } from 'react';

const P: Record<string, string> = {
  select: 'M5 3l13 8-6 1.5L9 19z',
  hand: 'M8 11V5.5a1.5 1.5 0 013 0V10m0-1V4.5a1.5 1.5 0 013 0V10m0-.5V6a1.5 1.5 0 013 0v7c0 4-2.5 7-6.5 7S5 17 4 14l-1-2.5a1.5 1.5 0 012.6-1.4L8 13',
  frame: 'M7 3v18M17 3v18M3 7h18M3 17h18',
  rect: 'M4 5h16v14H4z',
  ellipse: 'M12 4a8 8 0 100 16 8 8 0 000-16z',
  polygon: 'M12 3l8.5 6.2-3.2 10H6.7l-3.2-10z',
  star: 'M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z',
  line: 'M5 19L19 5',
  pen: 'M12 19l7-7 3 3-7 7zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18M2 2l7.6 7.6M11 11a2 2 0 100-4 2 2 0 000 4z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 100-.01',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4.1M6.6 6.6A16.6 16.6 0 002 12s3.5 7 10 7a9.7 9.7 0 005.4-1.6M9.9 9.9a3 3 0 004.2 4.2',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4',
  unlock: 'M6 11h12v10H6zM8 11V7a4 4 0 017.7-1.5',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  chevron: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  group: 'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  stop: 'M7 7h10v10H7z',
  minimize: 'M5 12h14',
  maximize: 'M4 4h16v16H4z',
  restore: 'M8 8h12v12H8zM4 16V4h12',
  close: 'M6 6l12 12M18 6L6 18',
  cube: 'M12 2l9 5v10l-9 5-9-5V7zM12 22V12M21 7l-9 5-9-5',
  square2d: 'M4 4h16v16H4z',
  grid: 'M4 4h16v16H4zM4 12h16M12 4v16',
  ruler: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  magnet: 'M6 3v8a6 6 0 0012 0V3h-4v8a2 2 0 01-4 0V3zM6 7h4M14 7h4',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1A1.7 1.7 0 009 19.4a1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1A1.7 1.7 0 004.6 9a1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  folder: 'M3 6h6l2 2h10v11H3z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  save: 'M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  pages: 'M7 3h10v18H7zM4 6v15h10',
  assets: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  attach: 'M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7',
  alignLeft: 'M4 3v18M8 7h10v4H8zM8 13h6v4H8z',
  alignHC: 'M12 3v18M6 7h12v4H6zM8 13h8v4H8z',
  alignRight: 'M20 3v18M6 7h10v4H6zM10 13h6v4h-6z',
  alignTop: 'M3 4h18M7 8v10h4V8zM13 8v6h4V8z',
  alignVC: 'M3 12h18M7 6v12h4V6zM13 8v8h4V8z',
  alignBottom: 'M3 20h18M7 6v10h4V6zM13 10v6h4v-6z',
  union: 'M4 4h10v6h6v10H10v-6H4z',
  subtract: 'M4 4h10v10H4zM14 10h6v10H10v-6',
  intersect: 'M10 10h4v4h-4zM4 4h10v10H4zM10 10h10v10H10z',
  exclude: 'M4 4h10v6h-4v4H4zM14 10h6v10H10v-6h4z',
  camera: 'M3 7h4l2-3h6l2 3h4v12H3zM12 17a4 4 0 100-8 4 4 0 000 8z',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z',
  upload: 'M12 21V9M7 14l5-5 5 5M5 3h14',
  extrude: 'M4 14l8-4 8 4-8 4zM4 14v-6l8-4 8 4v6M12 10v8',
  cpu: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  check: 'M5 12l5 5 9-10',
  alert: 'M12 8v5M12 16v.5M10.3 3.9L2.5 18a2 2 0 001.7 3h15.6a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  bot: 'M5 8h14v11H5zM12 4v4M9 13v1M15 13v1M2 12v3M22 12v3',
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      <path d={P[name]} />
    </svg>
  );
}
