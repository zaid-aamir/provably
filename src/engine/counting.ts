/**
 * Headline counting rules, from evidence alone. The engine builds Report.headline with these,
 * the UI uses them to list the items behind a number, and the contract tests check fixtures
 * with them. Pure: ES lib only.
 */
import type { Evidence, Headline } from './types';

export type CountKey = 'commit' | 'pr';
type ItemId = string | number;
/** The only Evidence fields that counting reads. */
export type Countable = Pick<Evidence, 'tier' | 'counts' | 'squashTrace'>;

/** Tier A/B evidence grouped by the headline item it counts for (counts.commit or counts.pr). */
export function evidenceByItem<T extends Countable>(evidence: readonly T[], key: CountKey): Map<ItemId, T[]> {
  const out = new Map<ItemId, T[]>();
  for (const e of evidence) {
    if (e.tier === 'C') continue;
    const id = e.counts[key];
    if (id === null) continue;
    const list = out.get(id);
    if (list) list.push(e);
    else out.set(id, [e]);
  }
  return out;
}

/** The headline fields that come from evidence: declared, byTier, viaSquashTrace. */
export function countDeclared(
  evidence: readonly Countable[],
  key: CountKey,
): Pick<Headline, 'declared' | 'byTier' | 'viaSquashTrace'> {
  const groups = evidenceByItem(evidence, key);
  let a = 0;
  let squash = 0;
  for (const items of groups.values()) {
    if (items.some((e) => e.tier === 'A')) a++;
    if (items.every((e) => e.squashTrace)) squash++;
  }
  return { declared: groups.size, byTier: { A: a, B: groups.size - a }, viaSquashTrace: squash };
}

/** floor(100 * declared / sampleSize), null for an empty sample. Never rounds up. */
export function percentFloor(declared: number, sampleSize: number): number | null {
  if (sampleSize <= 0) return null;
  return Math.floor((100 * declared) / sampleSize);
}
