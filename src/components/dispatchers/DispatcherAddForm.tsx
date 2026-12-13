import React from 'react';

interface Props {
  newShortName: string;
  newName: string;
  newBadge: string;
  onShortNameChange: (v: string) => void;
  onNameChange: (v: string) => void;
  onBadgeChange: (v: string) => void;
  onAdd: () => void;
  onCancel: () => void;
  duplicateId?: boolean;
}

const DispatcherAddForm: React.FC<Props> = ({
  newShortName,
  newName,
  newBadge,
  onShortNameChange,
  onNameChange,
  onBadgeChange,
  onAdd,
  onCancel,
  duplicateId,
}) => {
  const canAdd = newShortName.trim().length > 0 && newName.trim().length > 0 && !duplicateId;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdd) return;
    onAdd();
  };

  return (
    <form className="add-dispatcher-bar" onSubmit={handleSubmit}>
      <div className="add-dispatcher-fields">
        <label className="inline-field">
          <span>ID</span>
          <input
            type="text"
            pattern="[^/]+"
            title="ID cannot contain a slash"
            autoFocus
            className="roster-input"
            placeholder="e.g. JSMITH"
            value={newShortName}
            onChange={(e) => onShortNameChange(e.target.value.toUpperCase())}
          />
        </label>
        <label className="inline-field inline-field--grow">
          <span>Name</span>
          <input
            type="text"
            className="roster-input"
            placeholder="Full name"
            value={newName}
            onChange={(e) => onNameChange(e.target.value)}
          />
        </label>
        <label className="inline-field inline-field--narrow">
          <span>Badge</span>
          <input
            type="text"
            pattern="[0-9]*"
            inputMode="numeric"
            className="roster-input"
            placeholder="Optional"
            value={newBadge}
            onChange={(e) => onBadgeChange(e.target.value)}
          />
        </label>
      </div>
      <div className="add-dispatcher-actions">
        {duplicateId && <span className="add-dispatcher-error">ID already exists</span>}
        <button className="btn-ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn-primary" type="submit" disabled={!canAdd}>
          Add dispatcher
        </button>
      </div>
    </form>
  );
};

export default DispatcherAddForm;
