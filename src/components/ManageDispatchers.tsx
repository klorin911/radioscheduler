import React, { useState, useMemo, useEffect, useRef } from 'react';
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
import { validPreferredTimes } from '../solver/utils/shiftUtils';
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

  const [shift, setShift] = useState('');
  const [workDay, setWorkDay] = useState('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState({ index: -1, descending: false });
  const actions = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close(e: Event) {
      if (actions.current && !actions.current.contains(e.target as Node)) actions.current.open = false;
    }
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  const filteredDispatchers = useMemo(() => {
    const trainers = new Set(dispatchers.map((d) => d.traineeOf).filter(Boolean));
    const byId = new Map(dispatchers.map((d) => [d.id, d]));
    const query = searchTerm.trim().toLowerCase();
    const items = dispatchers
      .map((person, originalIndex) => {
        const trainer =
          person.followTrainerSchedule && person.traineeOf ? byId.get(person.traineeOf) : undefined;
        const d = trainer ? { ...person, shift: trainer.shift, workDays: trainer.workDays } : person;
        const roles = [];
        if (validPreferredTimes(d).length < (d.preferredTimeBlocks?.length ?? 0)) roles.push('Invalid times');
        if (d.isTrainee) roles.push('Trainee');
        if (trainers.has(d.id)) roles.push('Trainer');
        if (d.excludeFromAutoSchedule) roles.push('Excluded');
        const roleLabel = roles.join(' · ');
        return {
          d,
          originalIndex,
          roles,
          roleLabel,
          fields: [
            d.id,
            d.name,
            d.shift ?? '',
            d.workDays?.join(' ') || 'All days',
            String(d.badgeNumber ?? ''),
            roleLabel,
          ],
        };
      })
      .filter(({ d, roles }) => {
        if (shift && shift !== d.shift) return false;
        if (workDay && d.workDays?.length && !d.workDays.includes(workDay)) return false;
        if (
          filter === 'Missing preferences'
            ? d.preferredChannels?.length && d.preferredTimeBlocks?.length
            : filter && !roles.includes(filter)
        )
          return false;
        return !query || `${d.id} ${d.name} ${d.badgeNumber ?? ''}`.toLowerCase().includes(query);
      });
    if (sort.index >= 0)
      items.sort(
        (a, b) =>
          a.fields[sort.index].localeCompare(b.fields[sort.index], undefined, { numeric: true }) *
          (sort.descending ? -1 : 1),
      );
    return items;
  }, [dispatchers, searchTerm, shift, workDay, filter, sort]);
  function clearFilters() {
    setShift('');
    setWorkDay('');
    setFilter('');
    setSearchTerm('');
  }
  const trimmedNewId = newShortName.trim().toUpperCase();
  const duplicateId = trimmedNewId.length > 0 && dispatchers.some((d) => d.id === trimmedNewId);

  const addDispatcher = () => {
    if (!trimmedNewId || trimmedNewId.includes('/') || !newName.trim() || duplicateId) return;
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
    clearFilters();
    setExpandedId(trimmedNewId);
    requestAnimationFrame(() =>
      document.querySelector('.roster-row[aria-expanded=true]')?.scrollIntoView({ block: 'start' }),
    );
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

  const update = <K extends keyof ExtendedDispatcher>(
    index: number,
    field: K,
    value: ExtendedDispatcher[K],
  ) => {
    const copy = [...dispatchers];
    const previous = copy[index];
    copy[index] = { ...previous, [field]: value };
    if (field === 'isTrainee' && !value) {
      copy[index].traineeOf = undefined;
      copy[index].followTrainerSchedule = false;
    }
    if (field === 'traineeOf' && !value) copy[index].followTrainerSchedule = false;
    if (field === 'id') {
      if (!copy.some((d) => d.id === previous.id)) {
        for (const [i, d] of copy.entries()) {
          if (d.traineeOf === previous.id) copy[i] = { ...d, traineeOf: String(value) };
        }
      }
      setExpandedId(String(value));
    }
    onChange(copy);
  };

  const remove = (index: number) => {
    const removedId = dispatchers[index]?.id;
    if (
      !window.confirm(
        `Delete ${removedId} — ${dispatchers[index].name}? Saved schedules retain this ID. Any linked trainees will need a new trainer.`,
      )
    )
      return;
    const unique = !dispatchers.some((d, i) => i !== index && d.id === removedId);
    const copy = dispatchers.map((d) =>
      unique && d.traineeOf === removedId ? { ...d, traineeOf: undefined, followTrainerSchedule: false } : d,
    );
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
    const updated = current.includes(day) ? current.filter((d) => d !== day) : [...current, day];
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
    update(
      index,
      'preferredChannels',
      current.filter((c) => c !== channel),
    );
  };

  const toggleTimeBlock = (index: number, timeBlock: string) => {
    const current = dispatchers[index].preferredTimeBlocks || [];
    const updated = current.includes(timeBlock)
      ? current.filter((t) => t !== timeBlock)
      : [...current, timeBlock];
    update(index, 'preferredTimeBlocks', updated);
  };

  const countText =
    filteredDispatchers.length !== dispatchers.length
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
          <select
            className="roster-filter"
            value={shift}
            aria-label="Filter by shift"
            onChange={(e) => setShift(e.target.value)}
          >
            <option value="">All shifts</option>
            {['A', 'B', 'C', 'D', 'E', 'F'].map((v) => (
              <option key={v} value={v}>
                Shift {v}
              </option>
            ))}
          </select>
          <select
            className="roster-filter"
            value={workDay}
            aria-label="Filter by work day"
            onChange={(e) => setWorkDay(e.target.value)}
          >
            <option value="">All days</option>
            {weekDays.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            className="roster-filter"
            value={filter}
            aria-label="Filter by role or preferences"
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">All dispatchers</option>
            {['Trainer', 'Trainee', 'Excluded', 'Missing preferences', 'Invalid times'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          {(shift || workDay || filter) && (
            <button className="btn-ghost" onClick={clearFilters}>
              Reset filters
            </button>
          )}
          <span className="roster-count">{countText}</span>
          {importNotice && (
            <span className="roster-import-notice" role="status">
              {importNotice}
            </span>
          )}
        </div>

        <div className="roster-toolbar-actions">
          <details
            className="roster-actions"
            ref={actions}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.currentTarget.open = false;
                e.currentTarget.querySelector('summary')?.focus();
              }
            }}
          >
            <summary>Roster actions</summary>
            <div
              className="more-menu-popover"
              onClick={() => {
                if (actions.current) actions.current.open = false;
              }}
            >
              <button className="btn-ghost" type="button" onClick={() => downloadPreferencesCsv(dispatchers)}>
                Export preferences CSV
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
                    'Move everyone’s work days forward one day?',
                  );
                  if (confirmed) rotateAllWorkDaysForward();
                }}
              >
                Rotate all work days
              </button>
            </div>
          </details>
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
            setImportNotice(`Updated ${count} dispatcher${count === 1 ? '' : 's'}`);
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

      <div className="roster-table-header">
        {['ID', 'Name', 'Shift', 'Work days', 'Badge', 'Role'].map((label, index) => (
          <button
            type="button"
            key={label}
            className={index === 4 ? 'align-right' : ''}
            onClick={() => setSort({ index, descending: sort.index === index && !sort.descending })}
            aria-label={`Sort by ${label}${sort.index === index ? (sort.descending ? ', currently descending' : ', currently ascending') : ''}`}
          >
            {label} {sort.index === index ? (sort.descending ? '↓' : '↑') : ''}
          </button>
        ))}
      </div>

      <div className="roster-list">
        {filteredDispatchers.map(({ d, roleLabel, originalIndex }) => {
          const isExpanded = d.id === expandedId;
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
                    dispatchers={dispatchers}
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
                  <button className="btn-ghost" type="button" onClick={() => setExpandedId(null)}>
                    Close
                  </button>
                </div>
              </div>
            </DispatcherListItem>
          );
        })}

        {dispatchers.length === 0 && (
          <div className="roster-empty">
            No dispatchers yet.
          </div>
        )}
        {dispatchers.length > 0 && filteredDispatchers.length === 0 && (
          <div className="roster-empty">
            No matches.{' '}
            <button type="button" className="btn-ghost" onClick={clearFilters}>
              Clear search and filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ManageDispatchers;
