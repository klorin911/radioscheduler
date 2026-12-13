import { days, type Schedule } from '../constants';
import type { ExtendedDispatcher } from '../appTypes';
import { buildDispatcherLookup } from '../utils/dispatcherLookup';
import { prepareDay } from './dayScheduler';
import type { WeekEdges } from './solverTypes';
import { assignFirstRadio, assignExtraRadio, radioShifts } from './utils/assignmentUtils';
import { assignUTSlots } from './utils/utAssignmentUtils';

export async function generateWeeklySchedule(
  current: Schedule,
  dispatchers: ExtendedDispatcher[],
  edges: WeekEdges = {},
): Promise<Schedule> {
  const schedule = {} as Schedule;
  const lookup = buildDispatcherLookup(dispatchers, edges);
  for (const day of days) schedule[day] = prepareDay(day, lookup, current[day]);

  const shifts = radioShifts(schedule, dispatchers, edges);
  assignFirstRadio(shifts);
  // Reserve primary UT before optional radio can exhaust someone's whole week.
  assignUTSlots(schedule, dispatchers, edges, 'primary');
  assignExtraRadio(shifts);
  assignUTSlots(schedule, dispatchers, edges, 'extra');
  return schedule;
}
