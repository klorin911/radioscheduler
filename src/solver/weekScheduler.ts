import { days, Day, Schedule, timeSlots } from '../constants';
import { ExtendedDispatcher } from '../appTypes';
import { generateScheduleForDay } from './dayScheduler';
import { ScheduleDay } from './solverTypes';
import { assignUTSlots } from './utils/utAssignmentUtils';
import { hasAnyAssignments } from './utils/scheduleOps';
import { applyShiftAwareFallback } from './utils/fallbackUtils';

export async function generateWeeklySchedule(
  current: Schedule,
  dispatchers: ExtendedDispatcher[]
): Promise<Schedule> {
  const newSchedule = {} as Schedule;
  const lockedUtSlots = new Set<string>();

  // Process each day (each day is cloned, normalized & sanitized inside generateScheduleForDay)
  for (const day of days) {
    const daySchedule = await processDaySchedule(day, dispatchers, current[day]);
    newSchedule[day] = daySchedule;

    // Record surviving pre-locked UT cells so UT matching preserves them
    for (const slot of timeSlots) {
      if (daySchedule[slot]['UT'] && daySchedule[slot]['UT'].trim().length > 0) {
        lockedUtSlots.add(`${day}|${slot}`);
      }
    }
  }

  // Assign at least one UT slot per eligible dispatcher per work week, then extra UT to volunteers
  assignUTSlots(newSchedule, dispatchers, lockedUtSlots);
  return newSchedule;
}

/**
 * Processes scheduling for a single day
 */
async function processDaySchedule(
  day: Day,
  dispatchers: ExtendedDispatcher[],
  currentDaySchedule: ScheduleDay
): Promise<ScheduleDay> {
  const solvedDay = await generateScheduleForDay(day, dispatchers, currentDaySchedule);

  if (!hasAnyAssignments(solvedDay)) {
    return applyShiftAwareFallback(day, dispatchers, solvedDay);
  }

  return solvedDay;
}
