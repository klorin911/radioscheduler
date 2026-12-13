import {
  days,
  isCellDisabled,
  selectableChannels,
  timeSlots,
  type Day,
  type Schedule,
  type TimeSlot,
} from '../../constants';
import type { ExtendedDispatcher } from '../../appTypes';
import type { ScheduleDay, WeekEdges } from '../solverTypes';
import { getSeniorityRank } from '../../utils/dispatcherLookup';
import {
  getEligibleSlots,
  isEligibleOnDayForSlot,
  isSpilloverSlotForShift,
  validPreferredTimes,
} from './shiftUtils';
import { isDispatcherInTimeslot } from './scheduleOps';

interface Block {
  day?: Day; // absent for an adjacent week's read-only block
  sheet: ScheduleDay;
  time: TimeSlot;
}

// A shift is one continuous window, even when its blocks live on two sheets.
// -1 is the Sunday before this week, 6 is the Sunday at the end of it.
export function shiftBlocks(
  person: ExtendedDispatcher,
  start: number,
  schedule: Partial<Schedule>,
  edges: WeekEdges,
): Block[] {
  const blocks: Block[] = [];
  for (const time of getEligibleSlots(person)) {
    const index = start + Number(isSpilloverSlotForShift(person.shift, time));
    const day = days[index];
    const sheet = index < 0 ? edges.previousSunday : index === days.length ? edges.nextMonday : schedule[day];
    if (sheet) blocks.push({ day, sheet, time });
  }
  return blocks;
}

export function hasRadio({ sheet, time }: Block, person: ExtendedDispatcher) {
  return selectableChannels.some((channel) => {
    const lead = sheet[time][channel]?.split('/')[0].trim();
    return lead === person.id;
  });
}

interface Shift {
  person: ExtendedDispatcher;
  blocks: Block[];
  count: number;
}

export function radioShifts(schedule: Partial<Schedule>, roster: ExtendedDispatcher[], edges: WeekEdges) {
  const shifts: Shift[] = [];
  const people = roster
    .filter((d) => !d.excludeFromAutoSchedule && !d.isTrainee && !d.traineeOf)
    .sort((a, b) => getSeniorityRank(a) - getSeniorityRank(b));
  for (const person of people) {
    for (let start = person.shift === 'F' ? -1 : 0; start < days.length; start++) {
      const blocks = shiftBlocks(person, start, schedule, edges);
      if (!blocks.some(({ day, time }) => day && isEligibleOnDayForSlot(person, day, time, undefined, edges)))
        continue;
      shifts.push({ person, blocks, count: blocks.filter((b) => hasRadio(b, person)).length });
    }
  }
  return shifts;
}

function radioChoices(shift: Shift, preferredOnly: boolean, includeOccupied = false) {
  const { person, blocks } = shift;
  const times = validPreferredTimes(person);
  const channels = person.preferredChannels ?? [];
  const candidates = [];
  for (const [index, { day, time, sheet }] of blocks.entries()) {
    // All blocks of this instance share the same start-day eligibility.
    if (!day || isDispatcherInTimeslot(person.id, sheet, time)) continue;
    const timeRank = times.indexOf(time);
    const adjacent = [blocks[index - 1], blocks[index + 1]].filter((b) => b && hasRadio(b, person)).length;
    const rowLoad = selectableChannels.filter((c) => sheet[time][c]).length;
    for (const channel of selectableChannels) {
      if ((!includeOccupied && sheet[time][channel]) || isCellDisabled(day, time, channel)) continue;
      const channelRank = channels.indexOf(channel);
      if (preferredOnly && channels.length && channelRank < 0) continue;
      candidates.push({
        key: `${day}|${time}|${channel}`,
        sheet,
        time,
        channel,
        channelRank: channelRank < 0 ? channels.length : channelRank,
        outsideTime: Number(times.length > 0 && timeRank < 0),
        timeRank,
        adjacent,
        rowLoad,
        channelLoad: timeSlots.filter((t) => sheet[t][channel]).length,
      });
    }
  }
  // A higher-ranked channel at another time beats a lower-ranked one at a preferred time.
  // Unlisted channels tie for last place. Spread equal choices out before filling gaps.
  return candidates.sort(
    (a, b) =>
      a.channelRank - b.channelRank ||
      a.outsideTime - b.outsideTime ||
      a.adjacent - b.adjacent ||
      a.timeRank - b.timeRank ||
      a.rowLoad - b.rowLoad ||
      a.channelLoad - b.channelLoad,
  );
}

// Try direct seniority-ordered picks first. If a shift would go without radio,
// move only newly generated first picks along a path ending at a free cell.
export function assignFirstRadio(shifts: Shift[]) {
  const owners = new Map<string, Shift>();
  function place(shift: Shift, visited: Set<Shift>): boolean {
    if (visited.has(shift)) return false;
    visited.add(shift);
    const choices = radioChoices(shift, false, true);
    const pick =
      choices.find(({ sheet, time, channel }) => !sheet[time][channel]) ??
      choices.find(({ key }) => {
        const owner = owners.get(key);
        return owner && place(owner, visited);
      });
    if (!pick) return false;
    // The caller replaces the previous cell only after a move succeeds.
    pick.sheet[pick.time][pick.channel] = shift.person.id;
    owners.set(pick.key, shift);
    shift.count = 1;
    return true;
  }
  for (const shift of shifts) if (!shift.count) place(shift, new Set());
}

export function assignExtraRadio(shifts: Shift[]) {
  const volunteers = shifts.filter((shift) => !shift.person.minimumRadioOnly);
  // Each pass advances one load level. A pre-filled shift rejoins at its own level.
  for (let load = 1; load < timeSlots.length; load++) {
    for (const preferredOnly of [true, false]) {
      for (const shift of volunteers) {
        if (shift.count !== load) continue;
        const [pick] = radioChoices(shift, preferredOnly);
        if (!pick) continue;
        pick.sheet[pick.time][pick.channel] = shift.person.id;
        shift.count++;
      }
    }
  }
}
