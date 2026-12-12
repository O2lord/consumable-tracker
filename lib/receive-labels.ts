/**
 * Receiving, said in the labels the receiver actually scans: a carton, a pack, or a bottle that came on its own.
 * A whole carton of 1,000 bottles is ONE label to scan, not 1,000. Pure helpers, shared by both receiving screens.
 */

export interface LabelTally {
  cartons: { sent: number; received: number };
  packs: { sent: number; received: number };
  /** Bottles that did not come inside a whole carton or pack: scanned one by one. */
  loose: { sent: number; received: number };
}

/** What is still to scan for one item, by kind of label. Counts only, never codes. */
export interface UnscannedLabels {
  itemName: string;
  cartons: number;
  packs: number;
  bottles: number;
}

export interface LabelCounts {
  cartons: number;
  packs: number;
  bottles: number;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** "1 carton, 3 packs and 12 bottles". Empty when there is nothing. */
export function describeLabelCounts(c: LabelCounts): string {
  const parts: string[] = [];
  if (c.cartons > 0) parts.push(plural(c.cartons, "carton", "cartons"));
  if (c.packs > 0) parts.push(plural(c.packs, "pack", "packs"));
  if (c.bottles > 0) parts.push(plural(c.bottles, "bottle", "bottles"));
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export interface LabelProgress {
  /** Labels scanned in so far, and labels to scan in all. */
  done: number;
  total: number;
  /** What was sent, and what is left to scan, by kind. */
  sent: LabelCounts;
  left: LabelCounts;
  /** The word for what `done` and `total` count: "cartons", "packs", "bottles" or, when mixed, "labels". */
  noun: string;
}

/**
 * `extraBottles` is how many bottles the screen knows were scanned beyond what the server's numbers say yet (scans
 * waiting on this device, or confirmed after the numbers were read). Only bottles can be waiting that way: carton and
 * pack labels are checked on the server as they are scanned.
 */
export function labelProgress(labels: LabelTally, extraBottles = 0): LabelProgress {
  const looseDone = Math.min(labels.loose.sent, labels.loose.received + Math.max(0, extraBottles));
  const sent: LabelCounts = { cartons: labels.cartons.sent, packs: labels.packs.sent, bottles: labels.loose.sent };
  const doneBy: LabelCounts = { cartons: labels.cartons.received, packs: labels.packs.received, bottles: looseDone };
  const left: LabelCounts = {
    cartons: Math.max(0, sent.cartons - doneBy.cartons),
    packs: Math.max(0, sent.packs - doneBy.packs),
    bottles: Math.max(0, sent.bottles - doneBy.bottles),
  };
  const kinds = [sent.cartons > 0, sent.packs > 0, sent.bottles > 0].filter(Boolean).length;
  const noun = kinds > 1 ? "labels" : sent.cartons > 0 ? "cartons" : sent.packs > 0 ? "packs" : "bottles";
  return {
    done: doneBy.cartons + doneBy.packs + doneBy.bottles,
    total: sent.cartons + sent.packs + sent.bottles,
    sent,
    left,
    noun,
  };
}

/** The word for one of `noun`, for "1 carton received". */
export function singular(noun: string): string {
  return noun === "labels" ? "label" : noun.replace(/s$/, "");
}
