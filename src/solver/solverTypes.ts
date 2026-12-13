import type { Schedule, Day } from '../constants';

export type ScheduleDay = Schedule[Day];

// Neighbouring sheets are read-only: two different Sunday nights touch a week.
export interface WeekEdges {
  previousSunday?: ScheduleDay;
  nextMonday?: ScheduleDay;
  previousSundayF?: string[];
}
