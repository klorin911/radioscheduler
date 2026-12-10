import React from 'react';
import { ExtendedDispatcher } from '../../appTypes';

interface Props {
  dispatcher: ExtendedDispatcher;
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

const DispatcherProfileSection: React.FC<Props> = ({ dispatcher, onUpdate }) => {
  return (
    <div className="editor-section">
      <div className="editor-section-title">Profile</div>
      <div className="profile-fields-grid">
        <label className="editor-field">
          <span>ID</span>
          <input
            type="text"
            value={dispatcher.id}
            onChange={(e) => onUpdate('id', e.target.value.toUpperCase())}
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
            value={dispatcher.shift || 'A'}
            onChange={(e) => onUpdate('shift', e.target.value)}
            className="editor-select"
          >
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
