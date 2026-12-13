import { timeSlots, columns, isCellDisabled, type Day } from '../constants';
import type { ExtendedDispatcher } from '../appTypes';
import type { ScheduleDay } from './solverTypes';
import {
  createEmptyScheduleDay,
  cloneScheduleDay,
  normalizeScheduleDayToIdsInPlace,
} from './utils/scheduleOps';
import { isEligibleOnDayForSlot, isSlotInShift } from './utils/shiftUtils';
import { assignFirstRadio, assignExtraRadio, radioShifts } from './utils/assignmentUtils';
import { buildDispatcherLookup, resolveParticipants, type DispatcherLookup } from '../utils/dispatcherLookup';

export function prepareDay(day: Day, lookup: DispatcherLookup, locked?: ScheduleDay): ScheduleDay {
  if (lookup.duplicates.size)
    throw new Error(`Duplicate dispatcher IDs: ${[...lookup.duplicates].join(', ')}`);
  const schedule = locked ? cloneScheduleDay(locked) : createEmptyScheduleDay();
  normalizeScheduleDayToIdsInPlace(schedule, lookup);
  for (const slot of timeSlots) {
    const seen = new Set<string>();
    for (const column of columns) {
      const value = schedule[slot][column];
      if (!value) continue;
      const people = resolveParticipants(value, lookup);
      const [lead, trainee] = people;
      const validPair =
        people.length === 1 || (people.length === 2 && column !== 'UT' && trainee.traineeOf === lead.id);
      if (
        isCellDisabled(day, slot, column) ||
        people.length !== value.split('/').length ||
        !validPair ||
        lead.isTrainee ||
        lead.traineeOf ||
        people.some((person) => {
          const trainer = person === trainee && person.followTrainerSchedule ? lead : undefined;
          return (
            seen.has(person.id) ||
            !isEligibleOnDayForSlot(person, day, slot, trainer, lookup.edges) ||
            !isSlotInShift(trainer?.shift ? trainer : person, slot)
          );
        })
      ) {
        schedule[slot][column] = '';
      } else {
        people.forEach((p) => seen.add(p.id));
      }
    }
  }
  return schedule;
}

// Standalone day preview. The weekly solver prepares all sheets before placing anyone.
export async function generateScheduleForDay(
  day: Day,
  dispatchers: ExtendedDispatcher[],
  locked?: ScheduleDay,
) {
  const schedule = prepareDay(day, buildDispatcherLookup(dispatchers), locked);
  const shifts = radioShifts({ [day]: schedule }, dispatchers, {});
  assignFirstRadio(shifts);
  assignExtraRadio(shifts);
  return schedule;
}
