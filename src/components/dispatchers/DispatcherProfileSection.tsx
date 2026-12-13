import React from 'react';
import { ExtendedDispatcher } from '../../appTypes';

interface Props {
  dispatcher: ExtendedDispatcher;
  dispatchers: ExtendedDispatcher[];
  onUpdate: <K extends keyof ExtendedDispatcher>(field: K, value: ExtendedDispatcher[K]) => void;
}

const shiftOptions = [
  { value: 'A', label: 'A (0300-1330)' },
  { value: 'B', label: 'B (0700-1730)' },
  { value: 'C', label: 'C (1100-2130)' },
  { value: 'D', label: 'D (1300-2330)' },
  { value: 'E', label: 'E (1700-0330)' },
  { value: 'F', label: 'F (2100-0730)' },
];

const DispatcherProfileSection: React.FC<Props> = ({ dispatcher, dispatchers, onUpdate }) => {
  return (
    <div className="editor-section">
      <div className="editor-section-title">Profile</div>
      <div className="profile-fields-grid">
        <label className="editor-field">
          <span>ID</span>
          <input
            type="text"
            defaultValue={dispatcher.id}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = dispatcher.id;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const next = e.target.value.trim().toUpperCase();
              e.target.value = dispatcher.id;
              if (next === dispatcher.id) return;
              if (!next || next.includes('/') || dispatchers.some((d) => d.id === next)) {
                window.alert('Use a unique ID without a slash.');
                return;
              }
              if (
                window.confirm(
                  'Change this ID? Existing schedules will keep the old ID and flag it for review.',
                )
              )
                onUpdate('id', next);
            }}
            className="editor-input"
          />
        </label>

        <label className="editor-field">
          <span>Name</span>
          <input
            type="text"
            value={dispatcher.name}
            onChange={(e) => onUpdate('name', e.target.value)}
            className="editor-input"
          />
        </label>

        <label className="editor-field">
          <span>Badge</span>
          <input
            type="number"
            value={dispatcher.badgeNumber ?? ''}
            onChange={(e) => {
              const value = e.target.value;
              const numValue = value ? parseInt(value, 10) : undefined;
              onUpdate('badgeNumber', numValue);
            }}
            className="editor-input"
          />
        </label>

        <label className="editor-field">
          <span>Shift</span>
          <select
            disabled={dispatcher.followTrainerSchedule}
            value={dispatcher.shift || ''}
            onChange={(e) => onUpdate('shift', e.target.value)}
            className="editor-select"
          >
            <option value="">Any shift</option>
            {shiftOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {typeof dispatcher.seniority === 'number' && (
        <div className="seniority-text">Seniority #{dispatcher.seniority}</div>
      )}
    </div>
  );
};

export default DispatcherProfileSection;
