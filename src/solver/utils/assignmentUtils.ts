import { Day, TimeSlot, Column, columns, timeSlots, isCellDisabled } from '../../constants';
import { ExtendedDispatcher } from '../../appTypes';
import { getSeniorityRank } from '../../utils/dispatcherLookup';
import { ScheduleDay, Assignment, AssignmentResult } from '../solverTypes';
import { getEligibleSlots, isEligibleOnDayForSlot, getPreviousDay } from './shiftUtils';
import { isDispatcherInTimeslot } from './scheduleOps';

// Debug logging toggle for scheduler utils
const DEBUG = false;
const log = (...args: unknown[]) => { if (DEBUG) console.log(...args); };

export interface DayFillCounts {
  colFillCount: Record<Column, number>;
  slotFillCount: Record<TimeSlot, number>;
}

export function buildDayFillCounts(schedule: ScheduleDay): DayFillCounts {
  const colFillCount = {} as Record<Column, number>;
  columns.forEach((c) => {
    if (c !== 'UT' && c !== 'RELIEF') colFillCount[c] = 0;
  });

  const slotFillCount = {} as Record<TimeSlot, number>;
  timeSlots.forEach((s) => {
    slotFillCount[s] = 0;
    columns.forEach((c) => {
      if (c === 'UT' || c === 'RELIEF') return;
      const v = schedule[s][c];
      if (v && v.trim().length > 0) {
        slotFillCount[s]++;
        colFillCount[c] = (colFillCount[c] || 0) + 1;
      }
    });
  });

  return { colFillCount, slotFillCount };
}

function recordFill(fillCounts: DayFillCounts | undefined, slot: TimeSlot, col: Column) {
  if (!fillCounts || col === 'UT' || col === 'RELIEF') return;
  fillCounts.slotFillCount[slot] = (fillCounts.slotFillCount[slot] || 0) + 1;
  fillCounts.colFillCount[col] = (fillCounts.colFillCount[col] || 0) + 1;
}

export function countRadioSlotsPerDispatcher(schedule: ScheduleDay): Map<string, number> {
  const counts = new Map<string, number>();
  timeSlots.forEach((slot) => {
    columns.forEach((col) => {
      if (col === 'UT' || col === 'RELIEF') return;
      const cell = schedule[slot][col];
      if (!cell || cell.trim().length === 0) return;
      const base = cell.includes('/') ? cell.split('/')[0].trim() : cell.trim();
      if (!base) return;
      counts.set(base, (counts.get(base) || 0) + 1);
    });
  });
  return counts;
}

/**
 * Filters and sorts dispatchers by availability and seniority
 */
export function prepareDispatchers(dispatchers: ExtendedDispatcher[], day: Day): ExtendedDispatcher[] {
  // Filter dispatchers available for this day
  const availableDispatchers = dispatchers.filter(d => {
    if (d.excludeFromAutoSchedule) {
      log(`[Scheduler] ${day}: Skipping ${d.id} - excluded from auto schedule`);
      return false;
    }
    // Trainees never get radio assignments (auto or manual)
    if (d.isTrainee || d.traineeOf) {
      log(`[Scheduler] ${day}: Skipping ${d.id} - trainee`);
      return false;
    }
    if (d.workDays && d.workDays.length > 0 && !d.workDays.includes(day)) {
      // Allow F-shift morning spillover eligibility if they worked the previous day
      const prev = getPreviousDay(day);
      const spilloverEligible = d.shift === 'F' && d.workDays.includes(prev);
      if (!spilloverEligible) {
        log(`[Scheduler] ${day}: Skipping ${d.id} - not a work day`);
        return false;
      }
    }
    return true;
  });
  
  // Sort by seniority (lower badge number = higher seniority)
  const sortedDispatchers = availableDispatchers.sort((a, b) => getSeniorityRank(a) - getSeniorityRank(b));
  
  log(`[Scheduler] ${day}: Processing ${sortedDispatchers.length} dispatchers by seniority`);
  return sortedDispatchers;
}

/**
 * Generates preferred assignments for a dispatcher with tiered fallback:
 * - Tier 1: Preferred time + preferred channel (balancing any unspecified dimension via fillCounts)
 * - Tier 2: Preferred time + any open radio channel (least-filled channel first)
 * - Tier 3: Preferred channel + any eligible time (least-filled time slot first)
 * Sorted by priority (lower = better).
 */
export function generatePreferredAssignments(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  fillCounts?: DayFillCounts
): Assignment[] {
  const counts = fillCounts ?? buildDayFillCounts(schedule);
  const eligibleSlots = getEligibleSlots(dispatcher);
  const radioColumns = columns.filter((col) => col !== 'UT' && col !== 'RELIEF') as Column[];

  const rawChannelPrefs = (dispatcher.preferredChannels ?? []).filter(
    (col): col is Column => radioColumns.includes(col as Column)
  );
  const rawTimePrefs = (dispatcher.preferredTimeBlocks ?? []).filter(
    (slot): slot is TimeSlot => eligibleSlots.includes(slot as TimeSlot)
  );

  const hasChannelPrefs = rawChannelPrefs.length > 0;
  const hasTimePrefs = rawTimePrefs.length > 0;
  if (!hasChannelPrefs && !hasTimePrefs) {
    return [];
  }

  const balancedEligibleSlots = [...eligibleSlots].sort(
    (a, b) => (counts.slotFillCount[a] || 0) - (counts.slotFillCount[b] || 0)
  );
  const balancedRadioCols = [...radioColumns].sort(
    (a, b) => (counts.colFillCount[a] || 0) - (counts.colFillCount[b] || 0)
  );

  const assignments: Assignment[] = [];
  const seen = new Set<string>();
  const pushTier = (slots: TimeSlot[], cols: Column[], tierOffset: number) => {
    const colWeightBase = cols.length + 1;
    slots.forEach((slot, timeIdx) => {
      cols.forEach((col, channelIdx) => {
        const key = `${slot}|${col}`;
        if (seen.has(key)) return;
        const current = schedule[slot][col];
        if (current && current.trim().length > 0) return;
        seen.add(key);
        assignments.push({
          slot,
          col,
          priority: tierOffset + timeIdx * colWeightBase + channelIdx,
        });
      });
    });
  };

  if (hasTimePrefs && hasChannelPrefs) {
    // Tier 1: exact (preferred time, preferred channel)
    pushTier(rawTimePrefs, rawChannelPrefs, 0);
    // Tier 2: preferred time + any open channel (least-filled first)
    pushTier(rawTimePrefs, balancedRadioCols, 1000);
    // Tier 3: preferred channel + any eligible time (least-filled first)
    pushTier(balancedEligibleSlots, rawChannelPrefs, 2000);
  } else if (hasTimePrefs) {
    // Preferred time + least-filled channel
    pushTier(rawTimePrefs, balancedRadioCols, 0);
  } else {
    // Preferred channel + least-filled eligible time slot
    pushTier(balancedEligibleSlots, rawChannelPrefs, 0);
  }

  return assignments.sort((a, b) => a.priority - b.priority);
}

function assignBalancedSlot(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  day: Day,
  fillCounts?: DayFillCounts
): { slot: TimeSlot; col: Column } | null {
  const counts = fillCounts ?? buildDayFillCounts(schedule);
  const eligibleSlots = getEligibleSlots(dispatcher);
  const dispatcherKey = dispatcher.id;

  const sortedEligibleSlots = [...eligibleSlots].sort(
    (a, b) => counts.slotFillCount[a] - counts.slotFillCount[b]
  );

  for (const slot of sortedEligibleSlots) {
    if (!isEligibleOnDayForSlot(dispatcher, day, slot)) continue;
    if (isDispatcherInTimeslot(dispatcherKey, schedule, slot)) continue;

    const candidateCols = columns.filter(
      (c) =>
        c !== 'UT' &&
        c !== 'RELIEF' &&
        !schedule[slot][c] &&
        !isCellDisabled(day, slot, c)
    );
    if (candidateCols.length === 0) continue;

    candidateCols.sort((c1, c2) => (counts.colFillCount[c1] || 0) - (counts.colFillCount[c2] || 0));
    const chosenCol = candidateCols[0];
    schedule[slot][chosenCol] = dispatcherKey;
    recordFill(counts, slot, chosenCol);
    return { slot, col: chosenCol };
  }

  return null;
}

/**
 * Assigns a minimum slot to a dispatcher without preferences
 */
export function assignMinimumSlot(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  day: Day,
  fillCounts?: DayFillCounts
): AssignmentResult {
  log(`[Scheduler] ${day}: ${dispatcher.id} has no preferences, assigning minimum slot`);
  const assignment = assignBalancedSlot(dispatcher, schedule, day, fillCounts);
  if (assignment) {
    log(`[Scheduler] ${day}: Assigned ${dispatcher.id} minimum slot at ${assignment.slot}/${assignment.col}`);
    return {
      success: true,
      assignment: { ...assignment, priority: 0 },
      dispatcherKey: dispatcher.id
    };
  }

  log(`[Scheduler] ${day}: ${dispatcher.id} could not be assigned any slot`);
  return { success: false, error: 'No available slots' };
}

/**
 * Assigns preferred slot to a dispatcher with preferences
 */
export function assignPreferredSlot(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  day: Day,
  fillCounts?: DayFillCounts
): AssignmentResult {
  const preferredAssignments = generatePreferredAssignments(dispatcher, schedule, fillCounts);
  
  log(`[Scheduler] ${day}: ${dispatcher.id} has ${preferredAssignments.length} preferred options`);

  const dispatcherKey = dispatcher.id;
  for (const a of preferredAssignments) {
    if (!isEligibleOnDayForSlot(dispatcher, day, a.slot)) continue;
    if (isCellDisabled(day, a.slot, a.col)) continue;
    if (isDispatcherInTimeslot(dispatcherKey, schedule, a.slot)) continue;
    const current = schedule[a.slot][a.col];
    if (current && current.trim().length > 0) continue;

    schedule[a.slot][a.col] = dispatcherKey;
    recordFill(fillCounts, a.slot, a.col);
    log(`[Scheduler] ${day}: Assigned ${dispatcher.id} to ${a.slot}/${a.col} (priority ${a.priority})`);
    return {
      success: true,
      assignment: a,
      dispatcherKey
    };
  }
  
  log(`[Scheduler] ${day}: No available preferred slots for ${dispatcher.id}`);
  return { success: false, error: 'No available preferred slots' };
}

/**
 * Assigns an additional radio slot to a dispatcher who wants extra radio
 */
export function assignExtraRadioSlot(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  day: Day,
  fillCounts?: DayFillCounts
): AssignmentResult {
  log(`[ExtraRadio] ${day}: Attempting extra radio assignment for ${dispatcher.id}`);

  const dispatcherKey = dispatcher.id;

  // 1) If dispatcher has preferences, try to assign a preferred slot first.
  if (hasPreferences(dispatcher)) {
    const preferredAssignments = generatePreferredAssignments(dispatcher, schedule, fillCounts).filter(a => a.col !== 'UT' && a.col !== 'RELIEF');
    for (const assignment of preferredAssignments) {
      if (
        isEligibleOnDayForSlot(dispatcher, day, assignment.slot) &&
        schedule[assignment.slot][assignment.col] === '' &&
        !isDispatcherInTimeslot(dispatcherKey, schedule, assignment.slot) &&
        !isCellDisabled(day, assignment.slot, assignment.col)
      ) {
        schedule[assignment.slot][assignment.col] = dispatcherKey;
        recordFill(fillCounts, assignment.slot, assignment.col);
        log(
          `[ExtraRadio] ${day}: Assigned preferred extra slot to ${dispatcher.id} at ${assignment.slot} ${assignment.col}`
        );
        return { success: true, assignment, dispatcherKey };
      }
    }
    log(`[ExtraRadio] ${day}: All preferred slots for ${dispatcher.id} were taken. Trying fallback.`);
  }

  // 2) Fallback – If no preferences OR all preferred slots were taken, find any available radio slot.
  const assignment = assignBalancedSlot(dispatcher, schedule, day, fillCounts);
  if (assignment) {
    log(`[ExtraRadio] ${day}: Assigned balanced fallback extra slot to ${dispatcher.id} at ${assignment.slot} ${assignment.col}`);
    return {
      success: true,
      assignment: { ...assignment, priority: 0 },
      dispatcherKey
    };
  }

  log(`[ExtraRadio] ${day}: No available extra slots for ${dispatcher.id}`);
  return { success: false, error: 'No available extra slots' };
}

/**
 * Checks if a dispatcher has preferences
 */
export function hasPreferences(dispatcher: ExtendedDispatcher): boolean {
  const hasChannelPrefs = !!(dispatcher.preferredChannels && dispatcher.preferredChannels.length > 0);
  const hasTimePrefs = !!(dispatcher.preferredTimeBlocks && dispatcher.preferredTimeBlocks.length > 0);
  return hasChannelPrefs || hasTimePrefs;
}
