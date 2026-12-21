// A single-part project has no pair to interfere and no second child to mate
// with. Its fit obligations are therefore N/A — but only when the manifest
// really is one part, it declares no interfaces, and the recorded delivery
// scope does not ask for assembly/motion/retention evidence.
//
// This is a scope decision, not a waiver: adding an assembly/motion/retention
// claim or a brief.verify kind brings the normal fit checks back. Printability,
// visual review and the part's insertion path are deliberately outside this
// scope and stay required.

import type { AssemblyManifest, ManifestNode } from './manifest.ts';

/** Claim/verify scope kinds that make the fit row applicable. */
export const FIT_SCOPE_KINDS = ['assembly', 'motion', 'retention'] as const;

export interface SinglePartFitScope {
  applicable: boolean;
  reason: string;
  partId?: string;
  version?: string;
  declaredScope: string[];
}

function hasInterface(node: ManifestNode): boolean {
  if ((node.interfaces?.length ?? 0) > 0) return true;
  return (node.children ?? []).some(hasInterface);
}

/**
 * Decide whether `manifest` is a declared single-part delivery whose fit
 * obligations are not applicable.
 *
 * The shape check is deliberately strict:
 *   - exactly one direct child of the root, and it is a part (no subassembly);
 *   - no declared interfaces anywhere;
 *   - at least one explicit scope declaration (brief.verify or claims);
 *   - neither class asks for assembly, motion or retention.
 *
 * `claims` is the loaded claims list, not just the manifest's stored claims:
 * the caller may have overridden it.
 */
export function singlePartFitScope(
  manifest: AssemblyManifest | null,
  claims: readonly { kind: string }[],
): SinglePartFitScope {
  const declaredScope = [
    ...new Set([
      ...(Array.isArray(manifest?.root?.brief?.verify) ? manifest.root.brief.verify : []),
      ...claims.map((claim) => claim.kind),
    ]),
  ];

  if (!manifest) {
    return { applicable: false, reason: 'no assembly manifest', declaredScope };
  }
  const children = manifest.root.children ?? [];
  const part = children.length === 1 && children[0]?.kind === 'part' ? children[0] : undefined;
  if (!part) {
    return {
      applicable: false,
      reason: 'manifest is not exactly one direct part with no subassembly',
      declaredScope,
    };
  }
  if (hasInterface(manifest.root)) {
    return { applicable: false, reason: 'manifest declares an interface', declaredScope };
  }
  if (declaredScope.length === 0) {
    return {
      applicable: false,
      reason: 'no declared verification scope (brief.verify / claims)',
      declaredScope,
    };
  }
  const requested = declaredScope.filter((kind) =>
    (FIT_SCOPE_KINDS as readonly string[]).includes(kind));
  if (requested.length > 0) {
    return {
      applicable: false,
      reason: `declared scope includes fit obligation(s): ${requested.join(', ')}`,
      declaredScope,
    };
  }
  return {
    applicable: true,
    partId: part.id,
    ...(part.version ? { version: part.version } : {}),
    declaredScope,
    reason: `single-part scope (${declaredScope.join(', ')}) excludes assembly/motion/retention; interference and interface obligations are not applicable`,
  };
}
