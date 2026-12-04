// Which attention pins are still alive, decided from the corpus the panel has.
//
// Kept pure and corpus-agnostic so the rule can be tested without React, a
// session, or a host: the panel hands in the pins, what the human spent, the
// project on screen, and the parts tree. "Expired" is never stored — this
// function IS the expiry rule, and it is the same one the user agreed to:
//
//   live  =  same project  ∧  part exists and is not retired  ∧
//            record is still current (version is the head; a run is carried)
//            ∧  not spent
//
// A pin the agent raised on v010 dies when v011 becomes the head. Nothing has
// to run for that to happen.

export interface AttentionPinView {
  readonly key: string;
  readonly partId: string;
  readonly project: string;
  readonly kind: 'version' | 'run';
  readonly id: string;
  readonly at: string;
  readonly note?: string;
  /** Session log seq at raise time; the chat's turn tail maps it to a turn. */
  readonly seq?: number;
}

/** The slice of a part the rule needs (structurally satisfied by PartProduct). */
export interface AttentionPartView {
  readonly id: string;
  readonly name?: string;
  readonly retiredAt?: string;
  readonly versions: readonly { readonly id: string }[];
  readonly runs: readonly { readonly id: string }[];
}

/**
 * Filter pins down to the ones worth showing.
 *
 * @param pins - newest first, as the store keeps them.
 * @param spent - record keys the human has acknowledged.
 * @param project - the project on screen ('' = none, which shows nothing).
 * @param parts - the panel's current parts tree.
 * @returns the live pins, order preserved.
 */
/**
 * The pins raised inside one turn, from the session log's sequence numbers.
 *
 * `seq` is optional for pins written before it existed: an old pin has no turn
 * and therefore never shows in a past turn's tail (the panel's inbox still has
 * it). Bounds are half-open at the end.
 *
 * @param pins - newest first.
 * @param startSeq - the turn's start event seq, or undefined for "no start".
 * @param endSeq - the turn's end event seq, or undefined for "still open".
 * @returns pins whose seq falls in the turn.
 */
export function pinsOfTurn(
  pins: readonly AttentionPinView[],
  startSeq: number | undefined,
  endSeq: number | undefined,
): AttentionPinView[] {
  if (startSeq === undefined) return [];
  return pins.filter((pin) =>
    typeof pin.seq === 'number' && pin.seq >= startSeq && (endSeq === undefined || pin.seq <= endSeq));
}

export function liveAttentionPins(
  pins: readonly AttentionPinView[],
  spent: readonly string[],
  project: string,
  parts: readonly AttentionPartView[],
  delivered: readonly string[] = [],
): AttentionPinView[] {
  if (!project) return [];
  const byId = new Map(parts.map((part) => [part.id, part]));
  return pins.filter((pin) => {
    if (pin.project !== project) return false;
    if (spent.includes(pin.key)) return false;
    const part = byId.get(pin.partId);
    if (!part || part.retiredAt) return false;
    // A version pin lives only while it is the head: the moment a newer
    // version lands, "look at this" is about history and attention is spent.
    // Delivery is the other terminal stage: once that revision was handed over
    // (the receipt names its versions), looking at it is no longer "next".
    if (pin.kind === 'version') {
      if (delivered.includes(pin.id)) return false;
      return part.versions[0]?.id === pin.id;
    }
    // A run pin lives while the part still carries that run. The run's own
    // staleness banner is a separate, already-existing signal.
    return part.runs.some((run) => run.id === pin.id);
  });
}
