import { Day, days, TimeSlot, timeSlots } from '../../constants';
import { ExtendedDispatcher } from '../../appTypes';
import { getSeniorityRank } from '../../utils/dispatcherLookup';
import type { ScheduleDay, WeekEdges } from '../solverTypes';
import { getEligibleSlots, isEligibleOnDayForSlot, isSlotInShift } from './shiftUtils';
import { isDispatcherInTimeslot } from './scheduleOps';

// Debug logging toggle for UT assignment
const DEBUG = false;
const log = (...args: unknown[]) => { if (DEBUG) console.log(...args); };
const warn = (...args: unknown[]) => { if (DEBUG) console.warn(...args); };

interface UtSlotRef {
  key: string;
  day: Day;
  slot: TimeSlot;
}

function makeSlotKey(day: Day, slot: TimeSlot): string {
  return `${day}|${slot}`;
}

function isDispatcherEligibleForUtSlot(
  dispatcher: ExtendedDispatcher,
  weekSchedule: Record<Day, ScheduleDay>,
  day: Day,
  slot: TimeSlot,
  edges: WeekEdges,
): boolean {
  const daySchedule = weekSchedule[day];
  if (!daySchedule) return false;
  if (!isSlotInShift(dispatcher, slot)) return false;
  if (!isEligibleOnDayForSlot(dispatcher, day, slot, undefined, edges)) return false;
  if (isDispatcherInTimeslot(dispatcher.id, daySchedule, slot)) return false;
  return true;
}

/**
 * Assigns at least one UT slot per eligible dispatcher per work week using
 * seniority-ordered maximum bipartite matching (augmenting paths), then
 * distributes remaining UT slots fairly to volunteers.
 */
export function assignUTSlots(
  weekSchedule: Record<Day, ScheduleDay>,
  dispatchers: ExtendedDispatcher[],
  edges: WeekEdges = {},
  phase: 'primary' | 'extra' | 'both' = 'both',
): void {
  log('[UT Assignment] Starting UT slot assignment for the week');

  // Track UT assignments per dispatcher
  const utAssignments = new Map<string, number>();

  // Map any identifier (id or name) to canonical id
  const idByAny = new Map<string, string>();
  dispatchers.forEach((d) => {
    if (d.name) idByAny.set(d.name, d.id);
  });
  dispatchers.forEach((d) => {
    if (d.id) idByAny.set(d.id, d.id);
  });

  // Count existing (pre-locked) UT assignments
  const dayUtCounts: Record<Day, number> = {} as Record<Day, number>;
  days.forEach((day) => {
    dayUtCounts[day] = 0;
    const daySchedule = weekSchedule[day];
    if (!daySchedule) return;
    timeSlots.forEach((slot) => {
      const utAssignee = daySchedule[slot]['UT'];
      if (!utAssignee || !utAssignee.trim()) return;
      dayUtCounts[day]++;
      const base = utAssignee.includes('/') ? utAssignee.split('/')[0].trim() : utAssignee.trim();
      const key = idByAny.get(base) || base;
      utAssignments.set(key, (utAssignments.get(key) || 0) + 1);
    });
  });

  // Eligible dispatchers sorted by seniority (lower rank = more senior)
  const sortedDispatchers = [...dispatchers]
    .filter((d) => !d.excludeFromAutoSchedule && !(d.isTrainee || d.traineeOf))
    .sort((a, b) => getSeniorityRank(a) - getSeniorityRank(b));

  // Assign one UT slot to every eligible dispatcher who doesn't already have one
  if (phase !== 'extra') assignPrimaryUTSlots(weekSchedule, sortedDispatchers, utAssignments, dayUtCounts, edges);

  // Assign remaining open UT slots fairly to volunteers
  if (phase !== 'primary') assignExtraUTSlots(weekSchedule, sortedDispatchers, utAssignments, edges);

  log('[UT Assignment] UT slot assignment complete');
}

/**
 * Assigns primary UT slots (one per dispatcher) using seniority-ordered augmenting paths.
 * Senior dispatchers get first pick of open slots; when a junior dispatcher has no directly
 * open slot, an augmenting path shifts movable primary assignments so everyone who can
 * receive a UT slot gets one without touching pre-locked UT cells.
 */
function assignPrimaryUTSlots(
  weekSchedule: Record<Day, ScheduleDay>,
  sortedDispatchers: ExtendedDispatcher[],
  utAssignments: Map<string, number>,
  dayUtCounts: Record<Day, number>,
  edges: WeekEdges,
): void {
  const byId = new Map<string, ExtendedDispatcher>(sortedDispatchers.map((d) => [d.id, d]));

  // Build list of all non-locked UT slots across the week
  const allOpenUtSlots: UtSlotRef[] = [];
  for (const day of days) {
    const daySchedule = weekSchedule[day];
    if (!daySchedule) continue;
    for (const slot of timeSlots) {
      const key = makeSlotKey(day, slot);
      if (daySchedule[slot]['UT'] && daySchedule[slot]['UT'].trim().length > 0) continue;
      allOpenUtSlots.push({ key, day, slot });
    }
  }

  // Precompute candidate UT slots for each unmatched dispatcher (ignoring current UT occupant,
  // since augmenting paths only move primary UT assignments and never double-book radio slots).
  const candidateSlotsByDispatcher = new Map<string, UtSlotRef[]>();
  const unmatched = sortedDispatchers.filter((d) => (utAssignments.get(d.id) || 0) === 0);

  for (const dispatcher of unmatched) {
    const eligibleSlotOrder = new Map(getEligibleSlots(dispatcher).map((s, idx) => [s, idx]));
    const candidates = allOpenUtSlots
      .filter(({ day, slot }) => isDispatcherEligibleForUtSlot(dispatcher, weekSchedule, day, slot, edges))
      .sort((a, b) => {
        const dayDiff = days.indexOf(a.day) - days.indexOf(b.day);
        if (dayDiff !== 0) return dayDiff;
        return (eligibleSlotOrder.get(a.slot) ?? 99) - (eligibleSlotOrder.get(b.slot) ?? 99);
      });
    candidateSlotsByDispatcher.set(dispatcher.id, candidates);
  }

  // Bipartite matching state: slotKey -> assigned dispatcherId
  const slotOwner = new Map<string, string>();
  const slotRefByKey = new Map<string, UtSlotRef>(allOpenUtSlots.map((s) => [s.key, s]));

  // Augmenting path DFS (Kuhn's algorithm)
  const tryAugment = (dispatcherId: string, visitedSlots: Set<string>): boolean => {
    const candidates = candidateSlotsByDispatcher.get(dispatcherId) || [];
    for (const cand of candidates) {
      if (visitedSlots.has(cand.key)) continue;
      visitedSlots.add(cand.key);

      const currentOwner = slotOwner.get(cand.key);
      if (!currentOwner || tryAugment(currentOwner, visitedSlots)) {
        if (!currentOwner) dayUtCounts[cand.day]++;
        slotOwner.set(cand.key, dispatcherId);
        return true;
      }
    }
    return false;
  };

  for (const dispatcher of unmatched) {
    const candidates = candidateSlotsByDispatcher.get(dispatcher.id) || [];
    if (candidates.length === 0) {
      warn(`[UT Assignment] Could not assign UT slot to ${dispatcher.id} - no eligible slots`);
      continue;
    }

    // Fast path: pick a directly-free slot, preferring days with fewer UT assignments so far
    const directFree = candidates
      .filter((c) => !slotOwner.has(c.key))
      .sort((a, b) => (dayUtCounts[a.day] || 0) - (dayUtCounts[b.day] || 0));

    if (directFree.length > 0) {
      const chosen = directFree[0];
      slotOwner.set(chosen.key, dispatcher.id);
      dayUtCounts[chosen.day] = (dayUtCounts[chosen.day] || 0) + 1;
      continue;
    }

    // Augmenting path: shift movable UT assignments to accommodate this dispatcher
    const visited = new Set<string>();
    if (tryAugment(dispatcher.id, visited)) {

      log(`[UT Assignment] Assigned ${dispatcher.id} via augmenting path`);
    } else {
      warn(`[UT Assignment] Could not assign UT slot to ${dispatcher.id} - no augmenting path found`);
    }
  }

  // Commit matched primary UT assignments to the schedule
  for (const [slotKey, dispatcherId] of slotOwner.entries()) {
    const ref = slotRefByKey.get(slotKey);
    if (!ref || !byId.has(dispatcherId)) continue;
    weekSchedule[ref.day][ref.slot]['UT'] = dispatcherId;
    utAssignments.set(dispatcherId, (utAssignments.get(dispatcherId) || 0) + 1);
    log(`[UT Assignment] Assigned ${dispatcherId} to UT on ${ref.day} ${ref.slot}`);
  }
}

/**
 * Assigns remaining empty UT slots fairly to volunteers (fewest UT slots first, tie-broken by seniority).
 * Never aborts early if an individual slot has no eligible volunteer.
 */
function assignExtraUTSlots(
  weekSchedule: Record<Day, ScheduleDay>,
  sortedDispatchers: ExtendedDispatcher[],
  utAssignments: Map<string, number>,
  edges: WeekEdges,
): void {
  const remainingSlots: UtSlotRef[] = [];
  for (const day of days) {
    const daySchedule = weekSchedule[day];
    if (!daySchedule) continue;
    for (const slot of timeSlots) {
      if (!daySchedule[slot]['UT'] || daySchedule[slot]['UT'].trim().length === 0) {
        remainingSlots.push({ key: makeSlotKey(day, slot), day, slot });
      }
    }
  }

  if (remainingSlots.length === 0) {
    log('[UT Assignment] No remaining UT slots to assign');
    return;
  }

  log(`[UT Assignment] ${remainingSlots.length} unfilled UT slots remain – assigning to volunteers`);

  // Dispatchers who volunteered for extra UT (already sorted by seniority)
  const extraUtDispatchers = sortedDispatchers.filter((d) => d.wantsExtraUtility);
  if (extraUtDispatchers.length === 0) {
    log('[UT Assignment] No volunteers for extra UT slots');
    return;
  }

  let unfilled = 0;
  for (const { day, slot } of remainingSlots) {
    const daySchedule = weekSchedule[day];
    if (!daySchedule) continue;

    // Pick eligible volunteer with the fewest UT slots so far (tie-break by seniority order)
    let bestVolunteer: ExtendedDispatcher | null = null;
    let bestCount = Number.POSITIVE_INFINITY;

    for (const dispatcher of extraUtDispatchers) {
      if (!isDispatcherEligibleForUtSlot(dispatcher, weekSchedule, day, slot, edges)) continue;
      const count = utAssignments.get(dispatcher.id) || 0;
      if (count < bestCount) {
        bestCount = count;
        bestVolunteer = dispatcher;
      }
    }

    if (bestVolunteer) {
      daySchedule[slot]['UT'] = bestVolunteer.id;
      utAssignments.set(bestVolunteer.id, bestCount + 1);
      log(`[UT Assignment] Assigned EXTRA UT to ${bestVolunteer.id} on ${day} ${slot}`);
    } else {
      unfilled++;
    }
  }

  if (unfilled > 0) {
    warn(`[UT Assignment] ${unfilled} UT slot(s) had no eligible volunteer`);
  }
}
