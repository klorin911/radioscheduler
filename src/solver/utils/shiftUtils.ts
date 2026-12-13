import { Day, TimeSlot, timeSlots, days } from '../../constants';
import type { WeekEdges } from '../solverTypes';
import { ExtendedDispatcher } from '../../appTypes';

/**
 * Define shift time slots for each shift letter
 */
export const SHIFT_SLOTS: Record<string, TimeSlot[]> = {
  A: ['0330-0530', '0530-0730', '0730-0930', '0930-1130', '1130-1330'],
  B: ['0730-0930', '0930-1130', '1130-1330', '1330-1530', '1530-1730'],
  C: ['1130-1330', '1330-1530', '1530-1730', '1730-1930', '1930-2130'],
  D: ['1330-1530', '1530-1730', '1730-1930', '1930-2130', '2130-2330'],
  E: ['1730-1930', '1930-2130', '2130-2330', '2330-0130', '0130-0330'],
  F: ['2130-2330', '2330-0130', '0130-0330', '0330-0530', '0530-0730'],
};

/**
 * Gets eligible time slots for a dispatcher based on their shift
 * If no shift is specified, returns all time slots
 */
export function getEligibleSlots(dispatcher: ExtendedDispatcher): TimeSlot[] {
  return dispatcher.shift ? SHIFT_SLOTS[dispatcher.shift] || [...timeSlots] : [...timeSlots];
}

/**
 * Checks if a time slot is within a dispatcher's shift
 */
export function isSlotInShift(dispatcher: ExtendedDispatcher, slot: TimeSlot): boolean {
  if (!dispatcher.shift) return true;
  const shiftSlots = SHIFT_SLOTS[dispatcher.shift];
  return shiftSlots ? shiftSlots.includes(slot) : true;
}

/**
 * Returns the previous day in the week (Monday -> Sunday, etc.)
 */
export function getPreviousDay(day: Day): Day {
  const idx = days.indexOf(day);
  const prevIdx = (idx - 1 + days.length) % days.length;
  return days[prevIdx] as Day;
}

// Early-morning slots on a day sheet that belong to the previous night's F-shift (2130-0730)
const F_SHIFT_MORNING_SPILLOVER_SLOTS: ReadonlySet<TimeSlot> = new Set<TimeSlot>(['0330-0530', '0530-0730']);

/**
 * Checks if a time slot on the current day's sheet is an overnight spillover
 * from the previous day's shift.
 *
 * Sheet day boundaries run 0330 -> 0330:
 * - Shift E (1730-0330) fits entirely on its start day's sheet (2330-0130 and 0130-0330 are at the bottom).
 * - Shift F (2130-0730) starts on day D (2130-2330, 2330-0130, 0130-0330) and finishes on day D+1's sheet
 *   at 0330-0530 and 0530-0730.
 */
export function isSpilloverSlotForShift(shift: string | undefined, slot: TimeSlot): boolean {
  return shift === 'F' && F_SHIFT_MORNING_SPILLOVER_SLOTS.has(slot);
}

/**
 * Determines if a dispatcher is eligible to work a specific timeslot on the given day.
 * Rules:
 * - If no workDays are defined, they are available every day.
 * - For F-shift morning spillover slots (0330-0530, 0530-0730), eligibility is determined by
 *   whether the dispatcher worked the PREVIOUS day (since those hours end the previous night's F-shift).
 * - For all other slots, eligibility is determined by whether the given day is in workDays.
 * - If followTrainerSchedule applies, trainer's days/shift are used.
 */
export function isEligibleOnDayForSlot(
  dispatcher: ExtendedDispatcher,
  day: Day,
  slot: TimeSlot,
  trainer?: ExtendedDispatcher,
  edges?: WeekEdges,
): boolean {
  // Resolve effective work days and shift (trainer may override for trainees following trainer schedule)
  let effectiveDays = dispatcher.workDays;
  let effectiveShift = dispatcher.shift as string | undefined;

  if (dispatcher.followTrainerSchedule && trainer) {
    effectiveDays = trainer.workDays;
    effectiveShift = trainer.shift ?? effectiveShift;
  }

  // A rotation for the new week must not change who worked last Sunday night.
  if (day === 'Monday' && edges?.previousSundayF && isSpilloverSlotForShift(effectiveShift, slot)) {
    return edges.previousSundayF.includes(trainer?.id ?? dispatcher.id);
  }

  // No workDays set -> available all days
  if (!effectiveDays || effectiveDays.length === 0) return true;

  // F-shift 0330-0530 and 0530-0730 on day D belong to the shift that started at 2130 on day D-1
  if (isSpilloverSlotForShift(effectiveShift, slot)) {
    return effectiveDays.includes(getPreviousDay(day));
  }

  // All other slots (including E-shift 2330-0330 and F-shift 2130-0330) belong to the current day's shift
  return effectiveDays.includes(day);
}

export function validPreferredTimes(person: ExtendedDispatcher): TimeSlot[] {
  const eligible = getEligibleSlots(person);
  return (person.preferredTimeBlocks ?? []).filter((time): time is TimeSlot =>
    eligible.includes(time as TimeSlot),
  );
}

export function shiftStartIndex(shift: string | undefined, day: Day, time: TimeSlot): number {
  return days.indexOf(day) - Number(isSpilloverSlotForShift(shift, time));
}
