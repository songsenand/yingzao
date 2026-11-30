// A one-shot handoff for a plugin-generated CAD delivery.
//
// `cad_deliver present` generates the bytes itself, marks the exact path, then
// dispatches core `present`. The pre-execute gate accepts that path once and
// nothing else: a model-supplied path (even a project file) is not a gate-owned
// artifact. The mark dies with the dispatch, so a later bare `present` of the
// same file is not a verified delivery either.

const generated = new Set<string>();

export function isGeneratedDelivery(path: string): boolean {
  return generated.has(path);
}

export function markGeneratedDelivery(path: string): void {
  generated.add(path);
}

/** True only for a path the CAD channel just generated; consuming makes it one-shot. */
export function consumeGeneratedDelivery(path: string): boolean {
  return generated.delete(path);
}
