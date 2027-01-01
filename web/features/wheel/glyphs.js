// Iconos de la rueda: línea de 1,5 px, caja de 24 y centrados a ojo. Sustituyen a los genéricos solo aquí.

export const ICONS = {
  'wheel-size': '<path d="M3 7.800h18" stroke-width="2"/><path d="M3 15.500h18" stroke-width="4.200"/>',
  'wheel-opacity': '<circle cx="12" cy="12" r="8.600" stroke-width="2"/><path d="M12 3.400a8.600 8.600 0 000 17.200z" fill="currentColor" stroke="none"/><path d="M15 9h.1M17.800 12h.1M15 15h.1" stroke-width="2.200"/>',
  'wheel-smoothing': '<path d="M2 13.500l1.800-5 1.700 8.500 2-11 1.900 10.500 1.600-5.500c1.500-4.500 3.300-3.500 4.200-.5s3 4.500 6.800.5" stroke-width="2.200"/>',
  'wheel-ring': '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="3.500"/><path d="M12 3.500v5M12 15.500v5M3.500 12h5M15.500 12h5"/>',
  'wheel-bar': '<rect x="3" y="8" width="18" height="8" rx="2.500"/><path d="M9 8v8M15 8v8"/>',
  'wheel-compact': '<rect x="5" y="8" width="14" height="8" rx="4"/><circle cx="9.300" cy="12" r="1.200" fill="currentColor"/>',
  'w-eraser': '<path d="M9 18.800l-4.200-4.200a2 2 0 010-2.800l7-7a2 2 0 012.800 0l4.600 4.600a2 2 0 010 2.800l-6.600 6.600z"/><path d="M8.300 8.300l7.400 7.400M9 18.800h10.500"/>',
  'w-eraser-soft': '<path d="M9 18.800l-4.200-4.200a2 2 0 010-2.800l7-7a2 2 0 012.800 0l4.600 4.600a2 2 0 010 2.800l-6.600 6.600z" stroke-dasharray=".1 2.900" stroke-width="1.800"/><path d="M8.300 8.300l7.400 7.400"/>',
  'w-eraser-item': '<path d="M8 15.500l-2.600-2.600a1.800 1.800 0 010-2.600l5.600-5.600a1.800 1.800 0 012.600 0l3.500 3.500a1.800 1.800 0 010 2.600L12.400 15.500z"/><path d="M8.200 7.500l6 6M4 19.700c3-2 5 1.400 8 0s5-1 8 0"/>',
  'w-lasso': '<path d="M7.200 15.300C4.600 14.300 3.300 12.400 3.300 10.300c0-3.400 3.800-6 8.700-6s8.700 2.600 8.700 6-3.800 6-8.700 6c-.9 0-1.700-.1-2.500-.200"/><circle cx="8.200" cy="16.300" r="1.700"/><path d="M8 18c.2 1.200-.3 2-1.500 2.600"/>',
  'w-text': '<path d="M5.500 7.300V5h13v2.300M12 5v14M9.300 19h5.400"/>',
  'w-knife': '<path d="M5 19L16.300 4.300c2.300 2.400 2.900 5.400 1.500 8.300l-6.600.9z"/><path d="M13.500 19h.1M16.800 19h.1M20 19h.1" stroke-width="1.800"/>',
  'w-nudge': '<path d="M3.500 8c4.300 0 4.300 10 8.500 10s4.200-10 8.500-10"/><path d="M12 4v8M9.300 9.500L12 12.200l2.700-2.700"/>',
  'w-dropper': '<path d="M4.500 19.500l.7-3.100 7.700-7.700 2.400 2.400-7.700 7.700z"/><path d="M11.300 7.100l5.600 5.600M14.200 8.400l2.300-2.300a1.700 1.700 0 012.400 2.400l-2.300 2.300"/>',
  'w-ruler': '<path d="M3.700 15.900L15.900 3.700l4.400 4.400L8.100 20.300z"/><path d="M7 12.600l1.900 1.900M10.100 9.500l2.700 2.700M13.200 6.400l1.900 1.900"/>',
  'w-hand': '<path d="M12 3.800v16.400M3.800 12h16.400M9.700 6.100L12 3.800l2.300 2.300M9.700 17.900l2.300 2.300 2.300-2.300M6.100 9.700L3.800 12l2.300 2.300M17.900 9.700l2.300 2.300-2.300 2.300"/>',
  'w-loupe': '<circle cx="10.700" cy="10.700" r="6.200"/><path d="M15.200 15.200l4.600 4.600M10.700 8.200v5M8.200 10.700h5"/>',
  'w-turn': '<path d="M18.900 12.700A7 7 0 1117 7.100l1.800 1.700"/><path d="M19 4.600v4.300h-4.300"/>',
  'w-plus': '<path d="M12 5v14M5 12h14"/>',
  'w-undo': '<path d="M10.200 4.600L3.400 10.300l6.800 5.700v-3.700c4.600-.1 7.700 1.500 9.900 5.900.2-6.600-3.700-10.300-9.900-10.500z" fill="currentColor" stroke-width=".8"/>',
  'w-redo': '<path d="M13.800 4.600l6.800 5.700-6.800 5.700v-3.700c-4.600-.1-7.700 1.500-9.900 5.900-.2-6.600 3.700-10.300 9.900-10.500z" fill="currentColor" stroke-width=".8"/>',
};
const BY_ID = {
  'mask-hard': 'w-eraser', 'mask-soft': 'w-eraser-soft', mask: 'w-eraser', 'erase-item': 'w-eraser-item', slice: 'w-eraser',
  select: 'w-lasso', text: 'w-text', nudge: 'w-nudge', picker: 'w-dropper', ruler: 'w-ruler', pan: 'w-hand', zoom: 'w-loupe', rotate: 'w-turn',
};
/** Icono propio para un pincel o herramienta, si lo hay. */
export const glyphOf = (id) => BY_ID[id] ?? null;
