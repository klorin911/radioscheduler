import { createEmptySchedule, loadDailyDetail, loadSchedule, type DailyDetailDoc } from '../appStorage';
import { columns, days, timeSlots, type Day, type Schedule, type TimeSlot, type Column } from '../constants';
import { buildDailyDetailDoc, isDailyDetailDoc, normalizeDailyDetailDoc } from './dailyDetail';
import type { ExtendedDispatcher } from '../appTypes';
import { buildDispatcherLookup } from './dispatcherLookup';
import type { WeekEdges } from '../solver/solverTypes';
import { generateWeeklySchedule } from '../solver/weekScheduler';

export type Panels = Pick<DailyDetailDoc, 'stabilizer' | 'teletype' | 'relief'>;
export interface Week {
  start: string;
  schedule: Schedule;
  // Absent on legacy schedules, where the origin of a filled cell is unknown.
  automatic?: Record<string, string>;
  sundayF?: string[];
  panels: Partial<Record<Day, Panels>>;
}

// Local noon keeps week boundaries stable across daylight saving changes.
export function dateAt(start: string, offset = 0) {
  const date = new Date(`${start}T12:00:00`);
  date.setDate(date.getDate() + offset);
  return date;
}
export function monday(date = new Date()) {
  const d = new Date(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function range(start: string) {
  const first = dateAt(start),
    last = dateAt(start, 6);
  const from = first.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: first.getFullYear() === last.getFullYear() ? undefined : 'numeric',
  });
  const to = last.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${from} – ${to}`;
}
const prefix = 'radio:week:';
const active = 'radio:active';
export function savedWeeks() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort()
    .reverse();
}
export function readWeek(start = localStorage.getItem(active) || monday()): Week {
  const saved = localStorage.getItem(prefix + start);
  if (saved) return JSON.parse(saved);
  const week: Week = { start, schedule: createEmptySchedule(), panels: {}, automatic: {} };
  // Import the previous undated workspace only on first launch; leave its keys intact.
  if (!localStorage.getItem(active)) {
    week.schedule = loadSchedule();
    if (localStorage.getItem('schedule')) delete week.automatic;
    for (const day of days) {
      const doc = loadDailyDetail(day);
      if (isDailyDetailDoc(doc)) {
        const { stabilizer, relief, teletype } = normalizeDailyDetailDoc(doc);
        week.panels[day] = { stabilizer, relief, teletype };
      }
    }
  }
  return week;
}
export function storeWeek(week: Week) {
  localStorage.setItem(prefix + week.start, JSON.stringify(week));
  localStorage.setItem(active, week.start);
}
export function detailFor(week: Week, day: Day, dispatchers: ExtendedDispatcher[]): DailyDetailDoc {
  return { ...buildDailyDetailDoc(day, week.schedule, dispatchers), ...week.panels[day] };
}

export function weekEdges(start: string): WeekEdges {
  // Never migrate, create, or update a neighbouring week just to inspect its edge.
  function adjacent(offset: number): Week | undefined {
    const saved = localStorage.getItem(prefix + monday(dateAt(start, offset)));
    return saved ? JSON.parse(saved) : undefined;
  }
  const previous = adjacent(-7);
  return {
    previousSunday: previous?.schedule.Sunday,
    previousSundayF: previous?.sundayF,
    nextMonday: adjacent(7)?.schedule.Monday,
  };
}

export function cellKey(day: Day, time: TimeSlot, column: Column) {
  return `${day}|${time}|${column}`;
}

export function editCell(week: Week, day: Day, time: TimeSlot, column: Column, value: string): Week {
  const { schedule } = week;
  const automatic = week.automatic && { ...week.automatic };
  if (automatic) delete automatic[cellKey(day, time, column)];
  return {
    ...week,
    automatic,
    schedule: {
      ...schedule,
      [day]: { ...schedule[day], [time]: { ...schedule[day][time], [column]: value } },
    },
  };
}

export async function reschedule(
  week: Week,
  roster: ExtendedDispatcher[],
  edges: WeekEdges,
  rebuildLegacy = false,
): Promise<Week> {
  const locked = createEmptySchedule();
  for (const day of days)
    for (const time of timeSlots)
      for (const column of columns) {
        const value = week.schedule[day][time][column];
        if (!value) continue;
        const generated = week.automatic?.[cellKey(day, time, column)] === value;
        const rebuild = rebuildLegacy && !week.automatic && column !== 'RELIEF' && !value.includes('/');
        if (!generated && !rebuild) locked[day][time][column] = value;
      }
  const schedule = await generateWeeklySchedule(locked, roster, edges);
  const automatic: Record<string, string> = {};
  const { byIdentifier } = buildDispatcherLookup(roster);
  for (const day of days)
    for (const time of timeSlots)
      for (const column of columns) {
        const value = schedule[day][time][column];
        if (!value || column === 'RELIEF' || value.includes('/')) continue;
        const manual = locked[day][time][column].trim();
        if (byIdentifier.get(manual)?.id !== value) automatic[cellKey(day, time, column)] = value;
      }
  const sundayF = roster
    .filter((d) => d.shift === 'F' && (!d.workDays?.length || d.workDays.includes('Sunday')))
    .map((d) => d.id);
  return { ...week, schedule, automatic, sundayF };
}
