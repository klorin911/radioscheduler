import React from 'react';
import { ExtendedDispatcher } from '../../appTypes';

interface Props {
  dispatcher: ExtendedDispatcher;
  roleLabel: string;
  isExpanded: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}

const DAY_SHORT: Record<string, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
  Sunday: 'Sun',
};

const DispatcherListItem: React.FC<Props> = ({
  dispatcher,
  roleLabel,
  isExpanded,
  onToggle,
  children,
}) => {
  const workDaysSummary =
    dispatcher.workDays && dispatcher.workDays.length > 0
      ? dispatcher.workDays.map((d) => DAY_SHORT[d] || d).join(' ')
      : 'All days';

  return (
    <div className={`roster-row-group${isExpanded ? ' expanded' : ''}`}>
      <button
        type="button"
        className="roster-row"
        aria-expanded={isExpanded}
        onClick={onToggle}
      >
        <span className="roster-col-id">{dispatcher.id}</span>
        <span className="roster-col-name">{dispatcher.name}</span>
        <span className="roster-col-shift">{dispatcher.shift || '—'}</span>
        <span className="roster-col-days">{workDaysSummary}</span>
        <span className="roster-col-badge">
          {dispatcher.badgeNumber !== undefined ? `#${dispatcher.badgeNumber}` : '—'}
        </span>
        <span className="roster-col-role">{roleLabel}</span>
        <span className="roster-col-chevron" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path
              d="M3 4.5L6 7.5L9 4.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      {isExpanded && children}
    </div>
  );
};

export default DispatcherListItem;
