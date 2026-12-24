// The positional part palette, shared by the panel preview and the host's
// whole-machine re-render. They must agree: the same node drawn by the host
// from a screenshot caption has to keep its colour.
//
// Declared `#rrggbb` on the manifest node wins; otherwise the palette is indexed
// by the node's position in manifest order (the filter for retired/unversioned
// nodes does not change the index the panel uses).
export const PART_PALETTE = ['#4a7dbd', '#c0392b', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'] as const;

export function hexToRgb(hex: string): [number, number, number] | undefined {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

export function partRgb(declared: unknown, index: number): [number, number, number] {
  const fromNode = typeof declared === 'string' ? hexToRgb(declared) : undefined;
  return fromNode ?? hexToRgb(PART_PALETTE[index % PART_PALETTE.length]!)!;
}
