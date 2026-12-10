import { Day, timeSlots, columns, isCellDisabled, Column } from '../constants';
import { ExtendedDispatcher } from '../appTypes';
import { ScheduleDay } from './solverTypes';
import { createEmptyScheduleDay, cloneScheduleDay, normalizeScheduleDayToIdsInPlace } from './utils/scheduleOps';
import { isEligibleOnDayForSlot, isSlotInShift } from './utils/shiftUtils';
import {
  prepareDispatchers,
  assignMinimumSlot,
  assignPreferredSlot,
  assignExtraRadioSlot,
  hasPreferences,
  buildDayFillCounts,
  countRadioSlotsPerDispatcher,
  type DayFillCounts,
} from './utils/assignmentUtils';
import { buildDispatcherLookup, resolveParticipants } from '../utils/dispatcherLookup';

// Debug logging toggle for day scheduler
const DEBUG = false;
const log = (...args: unknown[]) => { if (DEBUG) console.log(...args); };
const warn = (...args: unknown[]) => { if (DEBUG) console.warn(...args); };

/**
 * Generate a schedule for a single day using optimized sequential assignment.
 * 
 * SCHEDULING RULES:
 * 1. Every dispatcher gets at least one slot per day
 * 2. Assignments respect dispatcher seniority number (lower rank = more senior; 1 = most senior)
 * 3. Shift-based slot assignment (dispatchers assigned within their shift hours when possible)
 * 4. Preference handling for channels and time blocks
 * 5. Tooltip consistency (store dispatcher.name || dispatcher.id)
 * 
 * @param day Day of week
 * @param dispatchers list including availability information (workDays, preferences)
 * @param locked existing assignments to keep
 */
export async function generateScheduleForDay(
  day: Day,
  dispatchers: ExtendedDispatcher[],
  locked?: ScheduleDay
): Promise<ScheduleDay> {
  log(`[Scheduler] ${day}: Starting schedule generation`);
  
  // Start with a single clone of locked assignments (or empty schedule), then normalize & sanitize in place
  const schedule: ScheduleDay = locked ? cloneScheduleDay(locked) : createEmptyScheduleDay();
  const lookup = buildDispatcherLookup(dispatchers);
  normalizeScheduleDayToIdsInPlace(schedule, lookup);
  sanitizeLockedAssignmentsInPlace(day, schedule, lookup);

  // Maintain running fill counts and per-dispatcher radio counts (respecting locked assignments)
  const fillCounts = buildDayFillCounts(schedule);
  const radioCounts = countRadioSlotsPerDispatcher(schedule);

  // Prepare dispatchers (filter and sort by seniority)
  const sortedDispatchers = prepareDispatchers(dispatchers, day);
  
  // Process each dispatcher in seniority order (skip those already assigned a locked radio slot)
  const assignmentResults = processDispatcherAssignments(schedule, sortedDispatchers, day, fillCounts, radioCounts);
  
  // Second pass (+ any additional balanced fill rounds if cells remain empty): extra radio slots
  const extraAssignmentResults = processExtraRadioAssignments(schedule, sortedDispatchers, day, fillCounts, radioCounts);
  
  log(`[Scheduler] ${day}: Assignment complete - ${assignmentResults.assigned}/${sortedDispatchers.length} dispatchers assigned, ${extraAssignmentResults.assigned} extra radio slots assigned`);
  return schedule;
}

/**
 * Processes primary assignments for all dispatchers
 */
function processDispatcherAssignments(
  schedule: ScheduleDay,
  dispatchers: ExtendedDispatcher[],
  day: Day,
  fillCounts: DayFillCounts,
  radioCounts: Map<string, number>
): { assigned: number; failed: number } {
  let assignedCount = 0;
  let failedCount = 0;
  
  for (const dispatcher of dispatchers) {
    if ((radioCounts.get(dispatcher.id) || 0) >= 1) {
      assignedCount++;
      continue;
    }
    const result = processDispatcherAssignment(dispatcher, schedule, day, fillCounts);
    if (result.success) {
      radioCounts.set(dispatcher.id, (radioCounts.get(dispatcher.id) || 0) + 1);
      assignedCount++;
    } else {
      failedCount++;
      warn(`[Scheduler] ${day}: Failed to assign ${dispatcher.id}: ${result.error}`);
    }
  }
  
  return { assigned: assignedCount, failed: failedCount };
}

/**
 * Processes a single dispatcher assignment
 */
function processDispatcherAssignment(
  dispatcher: ExtendedDispatcher,
  schedule: ScheduleDay,
  day: Day,
  fillCounts: DayFillCounts
) {
  log(`[Scheduler] ${day}: Processing ${dispatcher.id}`);
  
  if (!hasPreferences(dispatcher)) {
    const result = assignMinimumSlot(dispatcher, schedule, day, fillCounts);
    if (result.success) {
      log(`[Scheduler] ${day}: ${dispatcher.id} assigned minimum slot, skipping preference assignment`);
    }
    return result;
  }
  
  const preferred = assignPreferredSlot(dispatcher, schedule, day, fillCounts);
  if (preferred.success) {
    return preferred;
  }
  const fallback = assignMinimumSlot(dispatcher, schedule, day, fillCounts);
  if (fallback.success) {
    log(`[Scheduler] ${day}: ${dispatcher.id} fallback to minimum slot after preferred options unavailable`);
  }
  return fallback;
}

function hasEmptyRadioCells(schedule: ScheduleDay, day: Day): boolean {
  return timeSlots.some((slot) =>
    columns.some(
      (col) =>
        col !== 'UT' &&
        col !== 'RELIEF' &&
        !isCellDisabled(day, slot, col) &&
        (!schedule[slot][col] || schedule[slot][col].trim().length === 0)
    )
  );
}

/**
 * Processes extra radio assignments for dispatchers who want them.
 * Keeps assigning in balanced rounds (fewest radio slots first, tie-broken by seniority)
 * until either all radio cells are filled or no eligible !minimumRadioOnly dispatcher can take one.
 */
function processExtraRadioAssignments(
  schedule: ScheduleDay,
  dispatchers: ExtendedDispatcher[],
  day: Day,
  fillCounts: DayFillCounts,
  radioCounts: Map<string, number>
): { assigned: number; failed: number } {
  const extraRadioDispatchers = dispatchers.filter(d => !d.minimumRadioOnly);
  let assignedCount = 0;
  let failedCount = 0;

  // Keep running balanced rounds while empty radio cells exist and progress is being made
  let targetCap = 2;
  while (hasEmptyRadioCells(schedule, day) && targetCap <= timeSlots.length) {
    let roundProgress = 0;

    for (const dispatcher of extraRadioDispatchers) {
      if ((radioCounts.get(dispatcher.id) || 0) >= targetCap) continue;
      const result = assignExtraRadioSlot(dispatcher, schedule, day, fillCounts);
      if (result.success) {
        radioCounts.set(dispatcher.id, (radioCounts.get(dispatcher.id) || 0) + 1);
        assignedCount++;
        roundProgress++;
      } else if (targetCap === 2) {
        failedCount++;
      }
    }

    if (roundProgress === 0) break;
    targetCap++;
  }
  
  return { assigned: assignedCount, failed: failedCount };
}

/**
 * Remove invalid existing assignments in place (day/shift violations, disabled cells, duplicates within a timeslot)
 */
function sanitizeLockedAssignmentsInPlace(
  day: Day,
  schedule: ScheduleDay,
  lookup: ReturnType<typeof buildDispatcherLookup>
): void {
  timeSlots.forEach((slot) => {
    const seen = new Set<string>();
    columns.forEach((col: Column) => {
      const val = schedule[slot][col];
      if (!val) return;

      if (isCellDisabled(day, slot, col)) {
        schedule[slot][col] = '';
        return;
      }

      const participants = resolveParticipants(val, lookup);
      if (participants.length === 0) {
        schedule[slot][col] = '';
        return;
      }

      const trainer = participants[0];
      const trainee = participants.length > 1 ? participants[1] : undefined;

      let valid = true;
      for (const person of participants) {
        const trainerRef = person.followTrainerSchedule && trainee && person === trainee ? trainer : undefined;
        const dayOk = isEligibleOnDayForSlot(person, day, slot, trainerRef);
        const shiftSubject = trainerRef && trainerRef.shift ? { ...person, shift: trainerRef.shift } : person;
        const shiftOk = isSlotInShift(shiftSubject as ExtendedDispatcher, slot);
        if (!(dayOk && shiftOk)) { valid = false; break; }
      }

      if (participants.some((p) => seen.has(p.id))) {
        valid = false;
      }

      if (!valid) {
        schedule[slot][col] = '';
        return;
      }

      participants.forEach((p) => seen.add(p.id));
    });
  });
}
