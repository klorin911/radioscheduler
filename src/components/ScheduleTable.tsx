import React, { useMemo, useCallback, useState } from 'react';
import '../styles/schedule-table.css';
import { columns, timeSlots, Column, TimeSlot, Day, Schedule, isCellDisabled } from '../constants';
import { ExtendedDispatcher } from '../appTypes';
import DispatcherDropdown from './DispatcherDropdown';
import '../styles/dispatcher-dropdown.css';
import { isSlotInShift, isEligibleOnDayForSlot } from '../solver/utils/shiftUtils';
import { buildDispatcherLookup, resolveParticipants, type DispatcherLookup } from '../utils/dispatcherLookup';

interface Props {
  day: Day;
  schedule: Schedule;
  dispatchers: ExtendedDispatcher[];
  lookup?: DispatcherLookup;
  onChange: (day: Day, time: TimeSlot, column: Column, value: string) => void;
  slotCounts: Record<string, number>;
}

interface CellAssessment {
  status: 'error' | 'warning' | undefined;
  reason: string | undefined;
}

interface CellProps {
  day: Day;
  timeSlot: TimeSlot;
  column: Column;
  value: string;
  status: 'error' | 'warning' | undefined;
  statusReason: string | undefined;
  disabled: boolean;
  dispatchers: ExtendedDispatcher[];
  lookup: DispatcherLookup;
  onScheduleChange: (day: Day, timeSlot: TimeSlot, column: Column, value: string) => void;
}

const ScheduleCell: React.FC<CellProps> = React.memo(({
  day,
  timeSlot,
  column,
  value,
  status,
  statusReason,
  disabled,
  dispatchers,
  lookup,
  onScheduleChange,
}) => {
  const handleCellChange = useCallback(
    (nextVal: string) => onScheduleChange(day, timeSlot, column, nextVal),
    [onScheduleChange, day, timeSlot, column]
  );

  const dropdownClassName = `${status === 'error' ? 'error' : status === 'warning' ? 'warning' : ''} ${disabled ? 'disabled' : ''}`.trim();
  const cellClassName = `schedule-cell${disabled ? ' disabled-cell' : ''}`;

  return (
    <td className={cellClassName}>
      <DispatcherDropdown
        value={value}
        dispatchers={dispatchers}
        lookup={lookup}
        onChange={handleCellChange}
        day={day}
        timeSlot={timeSlot}
        column={column}
        className={dropdownClassName}
        disabled={disabled}
        status={status}
        statusReason={statusReason}
      />
    </td>
  );
});

ScheduleCell.displayName = 'ScheduleCell';

const ScheduleTable: React.FC<Props> = ({ day, schedule, dispatchers, lookup: externalLookup, onChange, slotCounts }) => {
  const [expandedCountGroup, setExpandedCountGroup] = useState<string | null>(null);

  const fallbackLookup = useMemo(
    () => (externalLookup ? null : buildDispatcherLookup(dispatchers)),
    [externalLookup, dispatchers]
  );
  const lookup = externalLookup ?? fallbackLookup!;
  const daySchedule = schedule[day];

  // Build duplicate map per timeslot for current day (any person assigned more than once)
  const duplicateIdsByTimeSlot = useMemo(() => {
    const map = {} as Record<TimeSlot, Set<string>>;
    for (const slot of timeSlots) {
      const counts = new Map<string, number>();
      for (const col of columns) {
        const val = daySchedule[slot][col] || '';
        if (!val) continue;
        const participants = resolveParticipants(val, lookup);
        for (const p of participants) {
          counts.set(p.id, (counts.get(p.id) || 0) + 1);
        }
      }
      const dups = new Set<string>();
      counts.forEach((count, id) => {
        if (count > 1) dups.add(id);
      });
      map[slot] = dups;
    }
    return map;
  }, [daySchedule, lookup]);

  // Compute cell status and human-readable reason
  const getCellAssessment = (timeSlot: TimeSlot, column: Column, value: string): CellAssessment => {
    if (!value) return { status: undefined, reason: undefined };
    const participants = resolveParticipants(value, lookup);
    if (participants.length === 0) return { status: undefined, reason: undefined };

    const trainer = participants[0];
    const trainee = participants.length > 1 ? participants[1] : undefined;

    const dupSet = duplicateIdsByTimeSlot[timeSlot];
    const hasDuplicate = dupSet ? participants.some((p) => dupSet.has(p.id)) : false;

    let violatesDay = false;
    let violatesShift = false;
    for (const person of participants) {
      const trainerForTrainee = person.followTrainerSchedule && trainee && person === trainee ? trainer : undefined;
      const dayOk = isEligibleOnDayForSlot(person, day, timeSlot, trainerForTrainee);
      const shiftOk = trainerForTrainee && trainerForTrainee.shift
        ? isSlotInShift({ ...person, shift: trainerForTrainee.shift }, timeSlot)
        : isSlotInShift(person, timeSlot);
      if (!dayOk) violatesDay = true;
      if (!shiftOk) violatesShift = true;
    }

    if (hasDuplicate || violatesDay || violatesShift) {
      const reasons: string[] = [];
      if (hasDuplicate) reasons.push('Already assigned at this time');
      if (violatesDay) reasons.push(`Not scheduled on ${day}`);
      if (violatesShift) reasons.push('Outside shift hours');
      return { status: 'error', reason: reasons.join(' · ') };
    }

    if (column !== 'UT' && column !== 'RELIEF') {
      const hasChannelPrefs = Array.isArray(trainer.preferredChannels) && trainer.preferredChannels.length > 0;
      const hasTimePrefs = Array.isArray(trainer.preferredTimeBlocks) && trainer.preferredTimeBlocks.length > 0;
      const channelOk = !hasChannelPrefs || trainer.preferredChannels!.includes(column);
      const timeOk = !hasTimePrefs || trainer.preferredTimeBlocks!.includes(timeSlot);
      if ((hasChannelPrefs || hasTimePrefs) && !(channelOk && timeOk)) {
        if (!channelOk && !timeOk) {
          return { status: 'warning', reason: 'Outside preferred channel and time' };
        }
        if (!channelOk) {
          return { status: 'warning', reason: 'Outside preferred channel' };
        }
        return { status: 'warning', reason: 'Outside preferred time' };
      }
    }

    return { status: undefined, reason: undefined };
  };

  const onScheduleChange = useCallback((d: Day, timeSlot: TimeSlot, column: Column, value: string) => {
    if (isCellDisabled(d, timeSlot, column)) return;

    const participants = resolveParticipants(value, lookup);
    if (participants.length > 0) {
      const trainer = participants[0];
      const trainee = participants.length > 1 ? participants[1] : undefined;
      const violatesDayEligibility = participants.some((person) => {
        const trainerForTrainee = person.followTrainerSchedule && trainee && person === trainee ? trainer : undefined;
        return !isEligibleOnDayForSlot(person, d, timeSlot, trainerForTrainee);
      });
      if (violatesDayEligibility) return;
    }

    onChange(d, timeSlot, column, value);
  }, [lookup, onChange]);

  const countGroups = useMemo(() => {
    const getEffectiveWorkDays = (person: ExtendedDispatcher): string[] | undefined => {
      if (person.followTrainerSchedule && person.isTrainee && person.traineeOf) {
        return lookup.byId.get(person.traineeOf)?.workDays ?? person.workDays;
      }
      return person.workDays;
    };

    const visible = dispatchers
      .filter((person) => {
        if (person.excludeFromAutoSchedule) return false;
        const effectiveWorkDays = getEffectiveWorkDays(person);
        if (!effectiveWorkDays || effectiveWorkDays.length === 0) return true;
        return effectiveWorkDays.includes(day);
      })
      .map((d) => ({ ...d, count: slotCounts[d.id] ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (visible.length === 0) return [];

    const zero: typeof visible = [];
    const one: typeof visible = [];
    const two: typeof visible = [];
    const threePlus: typeof visible = [];
    for (const d of visible) {
      if (d.count === 0) zero.push(d);
      else if (d.count === 1) one.push(d);
      else if (d.count === 2) two.push(d);
      else threePlus.push(d);
    }

    return [
      { key: 'zero', label: '0 slots', items: zero },
      { key: 'one', label: '1 slot', items: one },
      { key: 'two', label: '2 slots', items: two },
      { key: 'three-plus', label: '3+ slots', items: threePlus },
    ].filter((g) => g.items.length > 0);
  }, [dispatchers, lookup, day, slotCounts]);

  const activeGroup = countGroups.find((g) => g.key === expandedCountGroup) ?? null;

  return (
    <div className="schedule-table-wrapper">
      <h1 className="schedule-print-title">{day} Radio Schedule</h1>
      <div className="schedule-sheet-scroll">
        <table className="schedule-table">
          <thead>
            <tr>
              <th className="time-col">Time</th>
              {columns.map((col) => (
                <th key={col}>{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {timeSlots.map((timeSlot) => (
              <tr key={timeSlot}>
                <td className="time-cell">{timeSlot}</td>
                {columns.map((column) => {
                  const value = daySchedule[timeSlot][column] || '';
                  const { status, reason } = getCellAssessment(timeSlot, column, value);
                  const disabled = isCellDisabled(day, timeSlot, column);
                  return (
                    <ScheduleCell
                      key={column}
                      day={day}
                      timeSlot={timeSlot}
                      column={column}
                      value={value}
                      status={status}
                      statusReason={reason}
                      disabled={disabled}
                      dispatchers={dispatchers}
                      lookup={lookup}
                      onScheduleChange={onScheduleChange}
                    />
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="daily-counts-summary" aria-label="Daily slot counts">
        <div className="counts-bar">
          <span className="counts-bar-label">Daily counts</span>
          {countGroups.length > 0 ? (
            <div className="counts-summary-list">
              {countGroups.map((g) => {
                const isExpanded = activeGroup?.key === g.key;
                return (
                  <button
                    key={g.key}
                    type="button"
                    className={`counts-summary-btn${isExpanded ? ' active' : ''}`}
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpandedCountGroup((prev) => (prev === g.key ? null : g.key))
                    }
                  >
                    {g.label} ({g.items.length})
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="counts-empty">No dispatchers scheduled for {day}.</span>
          )}
        </div>

        {activeGroup && (
          <div className="counts-detail-row">
            {activeGroup.items.map((d) => (
              <span key={d.id} className="counts-person">
                {d.name || d.id}
                {activeGroup.key === 'three-plus' ? ` (${d.count})` : ''}
              </span>
            ))}
          </div>
        )}

        {/* Print-only full breakdown */}
        <div className="counts-print-list">
          {countGroups.map((g) => (
            <div key={g.key} className="counts-print-group">
              <strong>{g.label} ({g.items.length}):</strong>{' '}
              {g.items.map((d) => `${d.name || d.id}${g.key === 'three-plus' ? ` (${d.count})` : ''}`).join(', ')}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default ScheduleTable;
