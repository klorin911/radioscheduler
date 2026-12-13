import { days, type Day } from '../constants';
import { dateAt, monday, range, savedWeeks } from '../utils/weeks';
import type { reviewWeek } from '../utils/coverage';
import { useMemo } from 'react';

interface Props {
  start: string;
  onWeek: (start: string) => void;
  day: Day;
  onDay: (day: Day) => void;
  review: ReturnType<typeof reviewWeek>;
}
export default function WeekBar({ start, onWeek, day, onDay, review: { reviews, totals } }: Props) {
  const weeks = useMemo(
    () =>
      Array.from(new Set([start, ...savedWeeks()]))
        .sort()
        .reverse(),
    [start],
  );
  const today = monday();
  return (
    <div className="week-bar">
      <div className="week-select">
        <button
          className="btn-ghost"
          aria-label="Previous week"
          onClick={() => onWeek(monday(dateAt(start, -7)))}
        >
          ‹
        </button>
        <label title="Choose a date to open its week">
          {range(start)}
          <input
            type="date"
            aria-label="Choose scheduling week"
            value={start}
            min="1900-01-01"
            max="9998-12-31"
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid) onWeek(monday(dateAt(e.target.value)));
            }}
          />
        </label>
        <button className="btn-ghost" aria-label="Next week" onClick={() => onWeek(monday(dateAt(start, 7)))}>
          ›
        </button>
        {start !== today && (
          <button className="btn-ghost" onClick={() => onWeek(today)}>
            This week
          </button>
        )}
        <select aria-label="Week history" value="" onChange={(e) => onWeek(e.target.value)}>
          <option disabled value="">
            Week history
          </option>
          {weeks.map((w) => (
            <option key={w} value={w}>
              {range(w)}
              {w === start ? ' · Open' : ''}
            </option>
          ))}
        </select>
        <span className="week-summary" role="status">
          {!totals.assigned && !totals.conflict ? (
            'Not scheduled'
          ) : (
            <>
              {totals.open + totals.utility + totals.conflict ? (
                `Week · ${totals.open} open radio · ${totals.utility} open UT · ${totals.conflict} conflicts`
              ) : (
                <strong>✓ Week covered</strong>
              )}
              {totals.preference > 0 && ` · ${totals.preference} preference ${totals.preference === 1 ? 'miss' : 'misses'}`}
              {totals.adjustment > 0 && ` · ${totals.adjustment} time adjustment${totals.adjustment === 1 ? '' : 's'}`}
            </>
          )}
        </span>
      </div>
      <div className="day-tabs" role="group" aria-label="Day of week">
        {days.map((d, i) => {
          const {
            assigned,
            issues: { open, utility, conflict, preference },
          } = reviews[d];
          const state =
            !assigned && !conflict.length
              ? 'blank'
              : conflict.length || open.length
                ? 'needs-review'
                : utility.length || preference.length
                  ? 'check'
                  : 'complete';
          const summary =
            assigned || conflict.length
              ? `${open.length} open radio, ${utility.length} open UT, ${conflict.length} conflicts, ${preference.length} preference misses`
              : 'Not scheduled';
          const date = dateAt(start, i);
          return (
            <button
              key={d}
              type="button"
              title={`${d} · ${summary}`}
              aria-label={`${d} ${date.toLocaleDateString('en-US')}: ${summary}`}
              aria-pressed={d === day}
              className={d === day ? 'active' : ''}
              onClick={() => onDay(d)}
            >
              {d.slice(0, 3)} {date.getDate()}
              <span className={`day-state ${state}`} aria-hidden>
                {state === 'complete' ? '✓' : state === 'needs-review' ? '!' : state === 'check' ? '△' : '–'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
