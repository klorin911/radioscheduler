import { useMemo, useRef, useState } from 'react';
import '../styles/schedule-table.css';
import { columns, timeSlots, Column, TimeSlot, Day, Schedule, isCellDisabled } from '../constants';
import { ExtendedDispatcher } from '../appTypes';
import DispatcherDropdown from './DispatcherDropdown';
import { isSlotInShift, isEligibleOnDayForSlot } from '../solver/utils/shiftUtils';
import type { DispatcherLookup } from '../utils/dispatcherLookup';
import type { Review, Issue } from '../utils/coverage';

import { cellKey } from '../utils/weeks';

interface Props {
  automatic?: Record<string, string>;
  day: Day;
  date: string;
  schedule: Schedule;
  dispatchers: ExtendedDispatcher[];
  lookup: DispatcherLookup;
  onChange: (day: Day, time: TimeSlot, column: Column, value: string) => void;
  review: Review;
}
const issueLabels: Record<Issue, [string, string?]> = {
  open: ['open radio'],
  utility: ['open UT'],
  conflict: ['conflict', 'conflicts'],
  preference: ['preference miss', 'preference misses'],
  adjustment: ['time adjustment', 'time adjustments'],
};

export default function ScheduleTable({
  day,
  date,
  schedule,
  dispatchers,
  lookup,
  onChange,
  review,
  automatic,
}: Props) {
  const [expandedCountGroup, setExpandedCountGroup] = useState<string | null>(null);
  const slotCounts = review.counts;
  const cursor = useRef<Partial<Record<Issue, string>>>({});
  const table = useRef<HTMLTableElement>(null);
  function jump(issue: Issue) {
    const items = review.issues[issue];
    const previous = items.findIndex((p) => `${p.time}:${p.column}` === cursor.current[issue]);
    const { time, column } = items[(previous + 1) % items.length];
    cursor.current[issue] = `${time}:${column}`;
    const button = table.current?.querySelector<HTMLButtonElement>(`[data-cell="${time}:${column}"] button`);
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    button?.focus({ preventScroll: true });
  }
  const countGroups = useMemo(() => {
    const visible = dispatchers
      .filter((person) => {
        if (person.excludeFromAutoSchedule) return false;
        const trainer =
          person.followTrainerSchedule && person.traineeOf ? lookup.byId.get(person.traineeOf) : undefined;
        return (
          !!slotCounts[person.id] ||
          timeSlots.some(
            (time) =>
              isSlotInShift(trainer ?? person, time) &&
              isEligibleOnDayForSlot(person, day, time, trainer, lookup.edges),
          )
        );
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
      <h1 className="schedule-print-title">
        {day}, {date} · Radio schedule
      </h1>
      <section className="coverage" aria-label={`${day} coverage`}>
        {review.assigned === 0 && !review.issues.conflict.length ? (
          <span className="start-hint">
            {dispatchers.length
              ? 'Auto-schedule or select a cell.'
              : 'Add dispatchers to start.'}
          </span>
        ) : (
          <>
            {(Object.keys(issueLabels) as Issue[]).map((issue) => {
              const n = review.issues[issue].length;
              if (issue === 'adjustment' && !n) return null;
              const [singular, plural = singular] = issueLabels[issue];
              const label = n === 1 ? singular : plural;
              return (
                <button
                  key={issue}
                  className={issue}
                  disabled={!n}
                  onClick={() => jump(issue)}
                  title={n ? `Find next: ${label}` : undefined}
                >
                  {n > 0 && issue !== 'adjustment' && (
                    <span aria-hidden>{issue === 'preference' ? '△' : issue === 'conflict' ? '!' : '+'}</span>
                  )}{' '}
                  {n} {label}
                </button>
              );
            })}
          </>
        )}
        <span className="operational-day">{day} 0330 → next day 0330</span>
      </section>
      <div className="schedule-sheet-scroll">
        <table
          ref={table}
          className={`schedule-table ${review.assigned ? '' : 'blank'}`}
          aria-label={`${day} radio assignments`}
        >
          <thead>
            <tr>
              <th className="time-col">Time</th>
              {columns.map((col) => (
                <th key={col} scope="col" title={col === 'RELIEF' ? 'Manual only' : undefined}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {timeSlots.map((time) => (
              <tr key={time}>
                <td className="time-cell">{time}</td>
                {columns.map((column) => {
                  const row = schedule[day][time];
                  const value = row[column];
                  const id = `${time}:${column}`;
                  if (isCellDisabled(day, time, column))
                    return (
                      <td
                        key={column}
                        data-cell={id}
                        className="schedule-cell disabled-cell"
                        title="MT not staffed"
                      >
                        {value && (
                          <button
                            className="dropdown-button conflict"
                            onClick={() => onChange(day, time, column, '')}
                            title="Clear assignment from closed slot"
                          >
                            Clear {value}
                          </button>
                        )}
                      </td>
                    );
                  return (
                    <td key={column} data-cell={id} className="schedule-cell">
                      <DispatcherDropdown
                        lookup={lookup}
                        value={value}
                        label={`${time} ${column}`}
                        slot={{ time, column, day, row, schedule }}
                        automatic={!!value && automatic?.[cellKey(day, time, column)] === value}
                        counts={slotCounts}
                        {...review.cells.get(id)}
                        onChange={(v) => onChange(day, time, column, v)}
                      />
                    </td>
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
                    onClick={() => setExpandedCountGroup((prev) => (prev === g.key ? null : g.key))}
                  >
                    {g.label} ({g.items.length})
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="counts-empty">No dispatchers.</span>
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
              <strong>
                {g.label} ({g.items.length}):
              </strong>{' '}
              {g.items
                .map((d) => `${d.name || d.id}${g.key === 'three-plus' ? ` (${d.count})` : ''}`)
                .join(', ')}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
