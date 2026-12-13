import type { WeekEdges } from '../solver/solverTypes';
import { ExtendedDispatcher, extractBadgeNumber } from '../appTypes';

export interface DispatcherLookup {
  edges: WeekEdges;
  duplicates: Set<string>;
  byId: Map<string, ExtendedDispatcher>;
  byIdentifier: Map<string, ExtendedDispatcher>;
  traineesByTrainerId: Map<string, ExtendedDispatcher[]>;
}

export function buildDispatcherLookup(dispatchers: ExtendedDispatcher[], edges: WeekEdges = {}): DispatcherLookup {
  const duplicates = new Set<string>();
  const byId = new Map<string, ExtendedDispatcher>();
  const byIdentifier = new Map<string, ExtendedDispatcher>();
  const traineesByTrainerId = new Map<string, ExtendedDispatcher[]>();

  for (const d of dispatchers) {
    if (d.name && !byIdentifier.has(d.name)) {
      byIdentifier.set(d.name, d);
    }
  }

  for (const d of dispatchers) {
    if (d.id) {
      if (byId.has(d.id)) duplicates.add(d.id);
      byId.set(d.id, d);
      byIdentifier.set(d.id, d);
    }
    if (d.isTrainee === true && d.traineeOf) {
      const list = traineesByTrainerId.get(d.traineeOf);
      if (list) {
        list.push(d);
      } else {
        traineesByTrainerId.set(d.traineeOf, [d]);
      }
    }
  }

  for (const id of duplicates) {
    byId.delete(id);
    byIdentifier.delete(id);
  }
  return { byId, byIdentifier, traineesByTrainerId, duplicates, edges };
}

export function resolveParticipants(
  value: string,
  lookup: DispatcherLookup
): ExtendedDispatcher[] {
  if (!value) return [];
  const parts = value.includes('/') ? value.split('/').map((s) => s.trim()) : [value.trim()];
  const result: ExtendedDispatcher[] = [];
  for (const part of parts) {
    if (!part) continue;
    const found = lookup.byIdentifier.get(part);
    if (found) result.push(found);
  }
  return result;
}

/**
 * Computes seniority rank (lower value = more senior).
 * Prefers explicit dispatcher.seniority (1 = most senior),
 * falls back to numeric/string badgeNumber, then extractBadgeNumber(id).
 */
export function getSeniorityRank(d: ExtendedDispatcher): number {
  if (typeof d.seniority === 'number' && !Number.isNaN(d.seniority)) {
    return d.seniority;
  }
  if (typeof d.badgeNumber === 'number' && !Number.isNaN(d.badgeNumber)) {
    return d.badgeNumber;
  }
  const raw: unknown = (d as unknown as { badgeNumber?: unknown }).badgeNumber;
  if (typeof raw === 'string') {
    const m = raw.match(/\d+/);
    if (m) return parseInt(m[0], 10);
  }
  return extractBadgeNumber(d.id);
}
