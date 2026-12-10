import React, { useState, useMemo, useEffect } from 'react';
import { ExtendedDispatcher } from '../appTypes';
import {
  DispatcherAddForm,
  DispatcherListItem,
  DispatcherProfileSection,
  DispatcherScheduleSection,
  DispatcherPreferencesSection,
  PreferencesImportPanel,
} from './dispatchers';
import { days as weekDays } from '../constants';
import { downloadPreferencesCsv } from '../utils/preferencesCsv';
import '../styles/manage-dispatchers.css';

interface Props {
  dispatchers: ExtendedDispatcher[];
  onChange: (list: ExtendedDispatcher[]) => void;
}

const ManageDispatchers: React.FC<Props> = ({ dispatchers, onChange }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [newShortName, setNewShortName] = useState('');
  const [newName, setNewName] = useState('');
  const [newBadge, setNewBadge] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Normalize legacy data: remove any 'RELIEF' entries from preferredChannels
  useEffect(() => {
    let changed = false;
    const updated = dispatchers.map((d) => {
      const pc = d.preferredChannels || [];
      if (pc.includes('RELIEF')) {
        changed = true;
        return { ...d, preferredChannels: pc.filter((ch) => ch !== 'RELIEF') };
      }
      return d;
    });
    if (changed) onChange(updated);
  }, [dispatchers, onChange]);

  // Filter dispatchers based on search term
  const filteredDispatchers = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return dispatchers;
    return dispatchers.filter((dispatcher) => {
      const matchesId = dispatcher.id.toLowerCase().includes(query);
      const matchesName = dispatcher.name.toLowerCase().includes(query);
      const matchesBadge = dispatcher.badgeNumber !== undefined && dispatcher.badgeNumber.toString().includes(query);
      return matchesId || matchesName || matchesBadge;
    });
  }, [dispatchers, searchTerm]);

  // Precompute trainer map for role labels
  const trainerIds = useMemo(() => {
    const set = new Set<string>();
    for (const d of dispatchers) {
      if (d.isTrainee && d.traineeOf) set.add(d.traineeOf);
    }
    return set;
  }, [dispatchers]);

  const trimmedNewId = newShortName.trim().toUpperCase();
  const duplicateId = trimmedNewId.length > 0 && dispatchers.some((d) => d.id === trimmedNewId);

  const addDispatcher = () => {
    if (!trimmedNewId || !newName.trim() || duplicateId) return;
    onChange([
      ...dispatchers,
      {
        id: trimmedNewId,
        name: newName.trim(),
        badgeNumber: newBadge.trim() ? parseInt(newBadge.trim(), 10) : undefined,
        preferredChannels: [],
        preferredTimeBlocks: [],
        workDays: [],
        shift: 'A',
        isTrainee: false,
        followTrainerSchedule: false,
        minimumRadioOnly: false,
        wantsExtraUtility: false,
        excludeFromAutoSchedule: false,
      },
    ]);
    setExpandedId(trimmedNewId);
    setNewShortName('');
    setNewName('');
    setNewBadge('');
    setAddOpen(false);
  };

  const cancelAdd = () => {
    setNewShortName('');
    setNewName('');
    setNewBadge('');
    setAddOpen(false);
  };

  const update = <K extends keyof ExtendedDispatcher>(index: number, field: K, value: ExtendedDispatcher[K]) => {
    const copy = [...dispatchers];
    const prevId = copy[index]?.id;
    copy[index] = { ...copy[index], [field]: value };
    onChange(copy);
    if (field === 'id' && prevId === expandedId) {
      setExpandedId(String(value));
    }
  };

  const remove = (index: number) => {
    const removedId = dispatchers[index]?.id;
    const copy = [...dispatchers];
    copy.splice(index, 1);
    onChange(copy);
    if (removedId === expandedId) {
      setExpandedId(null);
    }
  };

  // Rotate each dispatcher's selected work days forward by one day (Mon->Tue, ..., Sun->Mon)
  const rotateAllWorkDaysForward = () => {
    const nextDay = (day: string): string => {
      const idx = (weekDays as readonly string[]).indexOf(day);
      if (idx === -1) return day;
      return weekDays[(idx + 1) % weekDays.length];
    };
    const rotated = dispatchers.map((d) => {
      const days = d.workDays || [];
      if (!Array.isArray(days) || days.length === 0) return d;
      const newDays = days.map(nextDay);
      const uniqueOrdered = weekDays.filter((wd) => newDays.includes(wd));
      return { ...d, workDays: uniqueOrdered } as ExtendedDispatcher;
    });
    onChange(rotated);
  };

  const toggleWorkDay = (index: number, day: string) => {
    const current = dispatchers[index].workDays || [];
    const updated = current.includes(day)
      ? current.filter((d) => d !== day)
      : [...current, day];
    update(index, 'workDays', updated);
  };

  const moveChannelUp = (index: number, channelIndex: number) => {
    if (channelIndex === 0) return;
    const current = [...(dispatchers[index].preferredChannels || [])];
    [current[channelIndex], current[channelIndex - 1]] = [current[channelIndex - 1], current[channelIndex]];
    update(index, 'preferredChannels', current);
  };

  const moveChannelDown = (index: number, channelIndex: number) => {
    const current = [...(dispatchers[index].preferredChannels || [])];
    if (channelIndex === current.length - 1) return;
    [current[channelIndex], current[channelIndex + 1]] = [current[channelIndex + 1], current[channelIndex]];
    update(index, 'preferredChannels', current);
  };

  const addChannel = (index: number, channel: string) => {
    const current = dispatchers[index].preferredChannels || [];
    if (!current.includes(channel)) {
      update(index, 'preferredChannels', [...current, channel]);
    }
  };

  const removeChannel = (index: number, channel: string) => {
    const current = dispatchers[index].preferredChannels || [];
    update(index, 'preferredChannels', current.filter((c) => c !== channel));
  };

  const toggleTimeBlock = (index: number, timeBlock: string) => {
    const current = dispatchers[index].preferredTimeBlocks || [];
    const updated = current.includes(timeBlock)
      ? current.filter((t) => t !== timeBlock)
      : [...current, timeBlock];
    update(index, 'preferredTimeBlocks', updated);
  };

  const countText =
    searchTerm.trim().length > 0
      ? `${filteredDispatchers.length} of ${dispatchers.length}`
      : `${dispatchers.length}`;

  return (
    <div className="manage-dispatchers-container">
      <div className="roster-toolbar">
        <div className="roster-toolbar-left">
          <div className="roster-search-wrap">
            <input
              type="text"
              className="roster-search-input"
              placeholder="Search by ID, name, or badge…"
              aria-label="Search dispatchers"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                className="roster-search-clear"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
              >
                Clear
              </button>
            )}
          </div>
          <span className="roster-count">{countText}</span>
          {importNotice && (
            <span className="roster-import-notice" role="status">
              {importNotice}
            </span>
          )}
        </div>

        <div className="roster-toolbar-actions">
          <button
            className="btn-ghost"
            type="button"
            onClick={() => downloadPreferencesCsv(dispatchers)}
          >
            Export CSV
          </button>
          <button
            className="btn-ghost"
            type="button"
            aria-expanded={importOpen}
            onClick={() => {
              setImportNotice(null);
              setAddOpen(false);
              setImportOpen((prev) => !prev);
            }}
          >
            Import preferences
          </button>
          <button
            className="btn-ghost"
            type="button"
            onClick={() => {
              const confirmed = window.confirm(
                'Rotate all selected work days forward by one (Mon→Tue, …, Sun→Mon)?'
              );
              if (confirmed) rotateAllWorkDaysForward();
            }}
          >
            Rotate all work days
          </button>
          <button
            className="btn-primary"
            type="button"
            aria-expanded={addOpen}
            onClick={() => {
              setImportOpen(false);
              setAddOpen((prev) => !prev);
            }}
          >
            Add dispatcher
          </button>
        </div>
      </div>

      {importOpen && (
        <PreferencesImportPanel
          dispatchers={dispatchers}
          onDownloadTemplate={() => downloadPreferencesCsv(dispatchers)}
          onClose={() => setImportOpen(false)}
          onApply={(updated, count) => {
            onChange(updated);
            setImportOpen(false);
            setImportNotice(`Updated preferences for ${count} dispatcher${count === 1 ? '' : 's'}`);
          }}
        />
      )}

      {addOpen && (
        <DispatcherAddForm
          newShortName={newShortName}
          newName={newName}
          newBadge={newBadge}
          onShortNameChange={setNewShortName}
          onNameChange={setNewName}
          onBadgeChange={setNewBadge}
          onAdd={addDispatcher}
          onCancel={cancelAdd}
          duplicateId={duplicateId}
        />
      )}

      <div className="roster-table-header" aria-hidden="true">
        <span>ID</span>
        <span>Name</span>
        <span>Shift</span>
        <span>Work days</span>
        <span className="align-right">Badge</span>
        <span>Role</span>
        <span />
      </div>

      <div className="roster-list">
        {filteredDispatchers.map((d) => {
          const originalIndex = dispatchers.indexOf(d);
          const isExpanded = d.id === expandedId;
          const roles: string[] = [];
          if (d.isTrainee) roles.push('Trainee');
          if (trainerIds.has(d.id)) roles.push('Trainer');
          if (d.excludeFromAutoSchedule) roles.push('Excluded');
          const roleLabel = roles.join(' · ');

          return (
            <DispatcherListItem
              key={`dispatcher-${d.id}-${originalIndex}`}
              dispatcher={d}
              roleLabel={roleLabel}
              isExpanded={isExpanded}
              onToggle={() => setExpandedId((prev) => (prev === d.id ? null : d.id))}
            >
              <div className="inline-editor">
                <div className="inline-editor-grid">
                  <DispatcherProfileSection
                    dispatcher={d}
                    onUpdate={(field, value) => update(originalIndex, field, value)}
                  />
                  <DispatcherScheduleSection
                    dispatcher={d}
                    dispatchers={dispatchers}
                    onUpdate={(field, value) => update(originalIndex, field, value)}
                    onToggleWorkDay={(day) => toggleWorkDay(originalIndex, day)}
                  />
                  <DispatcherPreferencesSection
                    dispatcher={d}
                    onUpdate={(field, value) => update(originalIndex, field, value)}
                    onMoveChannelUp={(idx) => moveChannelUp(originalIndex, idx)}
                    onMoveChannelDown={(idx) => moveChannelDown(originalIndex, idx)}
                    onAddChannel={(ch) => addChannel(originalIndex, ch)}
                    onRemoveChannel={(ch) => removeChannel(originalIndex, ch)}
                    onToggleTimeBlock={(tb) => toggleTimeBlock(originalIndex, tb)}
                  />
                </div>
                <div className="inline-editor-footer">
                  <button
                    className="delete-dispatcher-btn"
                    type="button"
                    onClick={() => remove(originalIndex)}
                  >
                    Delete dispatcher
                  </button>
                  <button
                    className="btn-ghost"
                    type="button"
                    onClick={() => setExpandedId(null)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </DispatcherListItem>
          );
        })}

        {dispatchers.length === 0 && (
          <div className="roster-empty">No dispatchers yet. Use Add dispatcher to start building the roster.</div>
        )}
        {dispatchers.length > 0 && filteredDispatchers.length === 0 && (
          <div className="roster-empty">No dispatchers match “{searchTerm}”.</div>
        )}
      </div>
    </div>
  );
};

export default ManageDispatchers;
