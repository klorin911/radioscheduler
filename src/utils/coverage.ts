import {
  columns,
  days,
  isCellDisabled,
  timeSlots,
  type Column,
  type Day,
  type Schedule,
  type TimeSlot,
} from '../constants';
import type { ExtendedDispatcher } from '../appTypes';
import {
  isEligibleOnDayForSlot,
  isSlotInShift,
  isSpilloverSlotForShift,
  getPreviousDay,
  validPreferredTimes,
  shiftStartIndex,
} from '../solver/utils/shiftUtils';
import { hasRadio, shiftBlocks } from '../solver/utils/assignmentUtils';
import { cellKey } from './weeks';
import { resolveParticipants, type DispatcherLookup } from './dispatcherLookup';

export type Issue = 'open' | 'utility' | 'conflict' | 'preference' | 'adjustment';
export interface Position {
  time: TimeSlot;
  column: Column;
}
export interface Review {
  issues: Record<Issue, Position[]>;
  cells: Map<string, { issue: Issue; reason: string }>;
  counts: Record<string, number>;
  assigned: number;
}
export function isRadio(column: Column) {
  return column !== 'UT' && column !== 'RELIEF';
}

// Evaluate the candidate in place of the current value, not in addition to it.
function evaluate(
  people: ExtendedDispatcher[],
  day: Day,
  position: Position,
  busy: Set<string>,
  lookup: DispatcherLookup,
) {
  const { time, column } = position;
  const [lead] = people;
  const conflicts: string[] = [];
  let blocked = false;
  for (const person of people) {
    const trainer = person !== lead && person.followTrainerSchedule ? lead : undefined;
    const effective = trainer?.shift ? trainer : person;
    if (!isEligibleOnDayForSlot(person, day, time, trainer, lookup.edges)) {
      conflicts.push(
        `${person.id} off ${isSpilloverSlotForShift(effective.shift, time) ? getPreviousDay(day) : day}`,
      );
      blocked = true;
    } else if (!isSlotInShift(effective, time)) conflicts.push(`${person.id} outside shift`);
    if (busy.has(person.id)) conflicts.push(`${person.id} already assigned`);
  }
  if (lead?.isTrainee || lead?.traineeOf) {
    conflicts.push('Requires a trainer');
    blocked = true;
  }
  if (people.length > 1 && (column === 'UT' || people.length !== 2 || people[1].traineeOf !== lead.id)) {
    conflicts.push('Check trainer pairing');
  }
  const preferences: string[] = [];
  let adjustment = '';
  if (isRadio(column)) {
    if (lead?.preferredChannels?.length && !lead.preferredChannels.includes(column))
      preferences.push('channel');
    const times = validPreferredTimes(lead);
    if (times.length && !times.includes(time)) {
      if (lead.preferredChannels?.includes(column)) {
        adjustment = `Preferred channel matched · Preferred times: ${times.join(', ')}`;
      } else preferences.push('time');
    }
  }
  return {
    blocked,
    adjustment,
    conflict: conflicts.join(' · '),
    preference: preferences.length ? `Outside preferred ${preferences.join(' and ')}` : '',
  };
}

function busyElsewhere(row: Schedule[Day][TimeSlot], column: Column, lookup: DispatcherLookup) {
  return new Set(
    columns.flatMap((c) =>
      c === column ? [] : resolveParticipants(row[c], lookup).map((person) => person.id),
    ),
  );
}
export function reviewDay(
  day: Day,
  schedule: Schedule,
  lookup: DispatcherLookup,
  automatic?: Record<string, string>,
): Review {
  const review: Review = {
    issues: { open: [], utility: [], conflict: [], preference: [], adjustment: [] },
    cells: new Map(),
    counts: Object.create(null),
    assigned: 0,
  };
  for (const time of timeSlots) {
    const row = schedule[day][time];
    for (const column of columns) {
      const position = { time, column };
      const value = row[column]?.trim();
      const mark = (issue: Issue, reason: string) => {
        review.issues[issue].push(position);
        review.cells.set(`${time}:${column}`, { issue, reason });
      };
      if (isCellDisabled(day, time, column)) {
        if (value) mark('conflict', 'Not staffed in this block');
        continue;
      }
      if (!value) {
        if (isRadio(column)) mark('open', 'Open radio slot');
        if (column === 'UT') mark('utility', 'Open utility slot');
        continue;
      }
      review.assigned++;
      const people = resolveParticipants(value, lookup);
      for (const p of people) review.counts[p.id] = (review.counts[p.id] ?? 0) + 1;
      if (people.length !== value.split('/').length) {
        mark('conflict', 'Dispatcher not found in roster');
        continue;
      }
      const { conflict, preference, adjustment } = evaluate(
        people,
        day,
        position,
        busyElsewhere(row, column, lookup),
        lookup,
      );
      if (conflict) mark('conflict', conflict);
      else if (adjustment || preference) {
        const message = adjustment || preference;
        const auto = automatic?.[cellKey(day, time, column)] === value;
        const reason = preference.includes('channel')
          ? 'Auto uses unlisted channels only after ranked choices run out'
          : 'Auto ranks channels before preferred times';
        mark(adjustment ? 'adjustment' : 'preference', auto ? `${message} · ${reason}` : message);
      }
    }
  }
  return review;
}
export function reviewWeek(schedule: Schedule, lookup: DispatcherLookup, automatic?: Record<string, string>) {
  const reviews = {} as Record<Day, Review>;
  const totals = { open: 0, utility: 0, conflict: 0, preference: 0, adjustment: 0, assigned: 0 };
  for (const day of days) {
    const review = reviewDay(day, schedule, lookup, automatic);
    reviews[day] = review;
    totals.assigned += review.assigned;
    for (const key of Object.keys(review.issues) as Issue[]) totals[key] += review.issues[key].length;
  }
  return { reviews, totals };
}
export interface SlotContext extends Position {
  day: Day;
  row: Schedule[Day][TimeSlot];
  schedule?: Schedule;
}
export function choices(lookup: DispatcherLookup, counts: Review['counts'], slot?: SlotContext) {
  const busy = slot ? busyElsewhere(slot.row, slot.column, lookup) : new Set<string>();
  function option(lead: ExtendedDispatcher, trainee?: ExtendedDispatcher) {
    const people = trainee ? [lead, trainee] : [lead];
    const { conflict, preference, adjustment, blocked } = slot
      ? evaluate(people, slot.day, slot, busy, lookup)
      : { conflict: '', preference: '', adjustment: '', blocked: false };
    const load = counts[lead.id] ?? 0;
    const radio = slot && isRadio(slot.column);
    const rank = radio ? (lead.preferredChannels?.indexOf(slot.column) ?? -1) : -1;
    const preferred = rank >= 0 || (radio && lead.preferredTimeBlocks?.includes(slot.time));
    const manual = lead.excludeFromAutoSchedule || trainee?.excludeFromAutoSchedule;
    const optedOut =
      radio &&
      lead.minimumRadioOnly &&
      (slot.schedule
        ? shiftBlocks(
            lead,
            shiftStartIndex(lead.shift, slot.day, slot.time),
            slot.schedule,
            lookup.edges,
          ).some((block) => (block.day !== slot.day || block.time !== slot.time) && hasRadio(block, lead))
        : load > 0);
    const recommended =
      slot &&
      !manual &&
      !preference &&
      !adjustment &&
      load < 2 &&
      !optedOut &&
      (radio ? preferred : slot.column === 'UT' && lead.wantsExtraUtility);
    const group = conflict ? 2 : recommended ? 0 : 1;
    const hint =
      conflict ||
      (optedOut && 'Prefers one radio block · already assigned this shift') ||
      preference ||
      (adjustment && `Choice ${rank + 1} · Time adjustment`) ||
      (manual
        ? 'Manual only'
        : rank >= 0
          ? `Choice ${rank + 1} · ${slot?.column}`
          : preferred
            ? 'Preferred time'
            : slot?.column === 'UT' && lead.wantsExtraUtility
              ? 'Extra utility'
              : '');
    return {
      value: people.map((p) => p.id).join('/'),
      name: people.map((p) => p.name).join(' / '),
      shift: lead.shift,
      load,
      group,
      hint,
      blocked,
      rank: rank < 0 ? Infinity : rank,
    };
  }
  const result = [];
  for (const d of lookup.byId.values()) {
    result.push(option(d));
    if (slot && slot.column !== 'UT')
      for (const trainee of lookup.traineesByTrainerId.get(d.id) ?? []) result.push(option(d, trainee));
  }
  return result.sort(
    (a, b) =>
      a.group - b.group ||
      Number(a.blocked) - Number(b.blocked) ||
      a.load - b.load ||
      a.rank - b.rank ||
      a.value.localeCompare(b.value),
  );
}
