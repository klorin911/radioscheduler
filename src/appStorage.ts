import { days, timeSlots, columns, Schedule, TimeSlot, Column, Day } from './constants';
import { Dispatcher } from './appTypes';

export const createEmptySchedule = (): Schedule => {
  const schedule = {} as Schedule;
  days.forEach((d) => {
    const dayObj = {} as { [T in TimeSlot]: { [C in Column]: string } };
    timeSlots.forEach((t) => {
      const slotObj = {} as { [C in Column]: string };
      columns.forEach((c) => {
        slotObj[c] = '';
      });
      dayObj[t] = slotObj;
    });
    schedule[d] = dayObj;
  });
  return schedule;
};

// SCHEDULE --------------------------------------------------
export const loadSchedule = (): Schedule => {
  try {
    const str = localStorage.getItem('schedule');
    if (str) return JSON.parse(str);
  } catch {
    // ignore
  }
  return createEmptySchedule();
};

// DISPATCHERS --------------------------------------------------
export const loadDispatchers = async (): Promise<Dispatcher[]> => {
  if (window.dispatcherAPI) return window.dispatcherAPI.getDispatchers();
  return JSON.parse(localStorage.getItem('dispatchers') ?? '[]');
};

export const saveDispatchers = async (dispatchers: Dispatcher[]) => {
  if (window.dispatcherAPI) {
    if (!(await window.dispatcherAPI.saveDispatchers(dispatchers))) throw new Error('Roster write failed');
  } else localStorage.setItem('dispatchers', JSON.stringify(dispatchers));
};

// DAILY DETAIL --------------------------------------------------
export type DailyDetailGrid = {
  headers: string[];
  rows: string[][]; // each row must have same length as headers
};

export type DailyDetailDoc = {
  grid: DailyDetailGrid;
  // Shift rosters under the grid
  rosters: {
    headers: string[]; // e.g., ["A SHIFT","B SHIFT","C SHIFT","E SHIFT","F SHIFT"]
    rows: string[][]; // columns correspond to headers
  };
  // Right-side panels
  stabilizer: { headers: [string, string, string]; rows: string[][] }; // [time, name1, name2]
  relief: { headers: [string, string]; rows: string[][] }; // [time, name]
  teletype: { headers: [string, string]; rows: string[][] }; // [time, name]
};

const detailKey = (day: Day) => `dailyDetail:${day}`;

export const loadDailyDetail = (day: Day): DailyDetailDoc | DailyDetailGrid | null => {
  try {
    const str = localStorage.getItem(detailKey(day));
    if (str) return JSON.parse(str) as DailyDetailDoc;
  } catch {
    // ignore
  }
  return null;
};
