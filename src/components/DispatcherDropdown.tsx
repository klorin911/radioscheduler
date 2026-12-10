import React, { useState, useRef, useEffect, useCallback, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { ExtendedDispatcher } from '../appTypes';
import { Day, TimeSlot, Column } from '../constants';
import { SHIFT_SLOTS, isEligibleOnDayForSlot } from '../solver/utils/shiftUtils';
import { buildDispatcherLookup, type DispatcherLookup } from '../utils/dispatcherLookup';
import DispatcherTooltip from './DispatcherTooltip';
import '../styles/dispatcher-dropdown.css';

interface Props {
  value: string;
  dispatchers: ExtendedDispatcher[];
  lookup?: DispatcherLookup;
  onChange: (value: string) => void;
  className?: string;
  day?: Day;
  timeSlot?: TimeSlot;
  column?: Column;
  disabled?: boolean;
  status?: 'error' | 'warning';
  statusReason?: string;
  ariaLabel?: string;
}

type FlatOption = {
  key: string;
  label: string;
  value: string;
  dispatcher?: ExtendedDispatcher;
  effectiveShift?: string;
};

type MenuPosition = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

function getEffectiveShift(
  dispatcher: ExtendedDispatcher | undefined,
  byId: Map<string, ExtendedDispatcher>
): string | undefined {
  if (!dispatcher) return undefined;
  if (dispatcher.isTrainee && dispatcher.followTrainerSchedule && dispatcher.traineeOf) {
    return byId.get(dispatcher.traineeOf)?.shift || dispatcher.shift;
  }
  return dispatcher.shift;
}

const DispatcherDropdown: React.FC<Props> = React.memo(({
  value,
  dispatchers,
  lookup: externalLookup,
  onChange,
  className,
  day,
  timeSlot,
  column,
  disabled,
  status,
  statusReason,
  ariaLabel,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [typingValue, setTypingValue] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

  const fallbackLookup = useMemo(
    () => (externalLookup ? null : buildDispatcherLookup(dispatchers)),
    [externalLookup, dispatchers]
  );
  const lookup = externalLookup ?? fallbackLookup!;

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setIsTyping(false);
    setTypingValue('');
    setHighlightedIndex(null);
  }, []);

  const handleSelect = useCallback((dispatcherName: string) => {
    onChange(dispatcherName);
    closeDropdown();
  }, [onChange, closeDropdown]);

  // Compute viewport-aware menu position
  const updateMenuPosition = useCallback(() => {
    const trigger = dropdownRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 8;
    const preferredMaxHeight = 240;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, 136);
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.left));

    if (openUpward) {
      setMenuPosition({
        left,
        width,
        bottom: window.innerHeight - rect.top + 2,
        maxHeight: Math.min(preferredMaxHeight, Math.max(120, spaceAbove - 4)),
      });
    } else {
      setMenuPosition({
        left,
        width,
        top: rect.bottom + 2,
        maxHeight: Math.min(preferredMaxHeight, Math.max(120, spaceBelow - 4)),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateMenuPosition();
    const handleReposition = () => updateMenuPosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updateMenuPosition]);

  // Only build filtered options when the dropdown is actually open
  const flatOptions = useMemo<FlatOption[]>(() => {
    if (!isOpen) return [];

    const searchTerm = typingValue.toLowerCase().trim();

    const filtered = !searchTerm
      ? dispatchers
      : dispatchers.filter((dispatcher) => {
          const idStartsWith = dispatcher.id.toLowerCase().startsWith(searchTerm);
          const nameStartsWith = !!dispatcher.name && dispatcher.name.toLowerCase().startsWith(searchTerm);
          if (idStartsWith || nameStartsWith) return true;

          // Also include a trainer if any of their present trainees match the search
          if (!dispatcher.isTrainee && !dispatcher.traineeOf && day && timeSlot && column !== 'UT') {
            const trainees = lookup.traineesByTrainerId.get(dispatcher.id);
            if (!trainees || trainees.length === 0) return false;
            return trainees.some((t) => {
              if (!isEligibleOnDayForSlot(t, day, timeSlot, dispatcher)) return false;
              const effShift = (t.followTrainerSchedule && dispatcher.shift) ? dispatcher.shift : t.shift;
              if (effShift && !(SHIFT_SLOTS[effShift] || []).includes(timeSlot)) return false;
              return (
                t.id.toLowerCase().startsWith(searchTerm) ||
                (t.name || '').toLowerCase().startsWith(searchTerm)
              );
            });
          }

          return false;
        });

    const flat: FlatOption[] = [{ key: 'none', label: '(None)', value: '' }];

    for (const dispatcher of filtered) {
      const uniqueKey = `${dispatcher.badgeNumber}-${dispatcher.id}`;
      flat.push({
        key: `d-${uniqueKey}`,
        label: dispatcher.id,
        value: dispatcher.id,
        dispatcher,
        effectiveShift: getEffectiveShift(dispatcher, lookup.byId),
      });

      if (column !== 'UT') {
        let trainees = lookup.traineesByTrainerId.get(dispatcher.id);
        if (trainees && trainees.length > 0) {
          if (searchTerm) {
            const trainerMatches =
              dispatcher.id.toLowerCase().startsWith(searchTerm) ||
              (dispatcher.name || '').toLowerCase().startsWith(searchTerm);
            if (!trainerMatches) {
              trainees = trainees.filter(
                (t) =>
                  t.id.toLowerCase().startsWith(searchTerm) ||
                  (t.name || '').toLowerCase().startsWith(searchTerm)
              );
            }
          }
          for (const t of trainees) {
            const pairValue = `${dispatcher.id}/${t.id}`;
            flat.push({
              key: `pair-${uniqueKey}-${t.badgeNumber}-${t.id}`,
              label: pairValue,
              value: pairValue,
            });
          }
        }
      }
    }

    return flat;
  }, [isOpen, typingValue, dispatchers, lookup, day, timeSlot, column]);

  // Close dropdown when clicking outside — checks both trigger and portal menu
  useEffect(() => {
    if (!isOpen && !isTyping) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const inTrigger = dropdownRef.current?.contains(target);
      const inMenu = menuRef.current?.contains(target);
      if (!inTrigger && !inMenu) {
        closeDropdown();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, isTyping, closeDropdown]);

  // Unified keyboard handler for both the button and hidden input
  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) {
      event.preventDefault();
      return;
    }

    if (isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setIsTyping(true);
      setHighlightedIndex((prev) => {
        if (flatOptions.length === 0) return null;
        const startAt = prev === null ? (flatOptions[0]?.label === '(None)' && flatOptions.length > 1 ? 1 : 0) : prev;
        return event.key === 'ArrowDown'
          ? Math.min(startAt + 1, flatOptions.length - 1)
          : Math.max(startAt - 1, 0);
      });
      return;
    }

    if (event.key.length === 1 || event.key === 'Backspace') {
      event.preventDefault();
      if (!isTyping) {
        setIsTyping(true);
        setIsOpen(true);
        setTypingValue(event.key === 'Backspace' ? '' : event.key);
      } else {
        setTypingValue((prev) => (event.key === 'Backspace' ? prev.slice(0, -1) : prev + event.key));
      }
      inputRef.current?.focus();
      return;
    }

    if (event.key === 'Enter') {
      if (isOpen && highlightedIndex !== null && flatOptions[highlightedIndex]) {
        handleSelect(flatOptions[highlightedIndex].value);
        event.preventDefault();
        return;
      }
      if (isTyping) {
        const searchTerm = typingValue.toLowerCase().trim();
        if (searchTerm && column !== 'UT') {
          for (const [trainerId, trainees] of lookup.traineesByTrainerId) {
            const match = trainees.find(
              (t) =>
                t.id.toLowerCase().startsWith(searchTerm) ||
                (t.name || '').toLowerCase().startsWith(searchTerm)
            );
            if (match) {
              handleSelect(`${trainerId}/${match.id}`);
              event.preventDefault();
              return;
            }
          }
        }

        const match = dispatchers.find(
          (d) =>
            d.id.toLowerCase().startsWith(searchTerm) ||
            (d.name && d.name.toLowerCase().startsWith(searchTerm))
        );
        if (match) handleSelect(match.id);
        event.preventDefault();
        return;
      }
    }

    if (event.key === 'Escape') {
      closeDropdown();
      event.preventDefault();
    }
  }, [disabled, isOpen, isTyping, typingValue, highlightedIndex, flatOptions, column, lookup, dispatchers, handleSelect, closeDropdown]);

  const handleButtonClick = useCallback(() => {
    if (disabled) return;
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsTyping(false);
        setTypingValue('');
        setTimeout(() => {
          inputRef.current?.focus();
        }, 0);
      } else {
        setIsTyping(false);
        setTypingValue('');
        setHighlightedIndex(null);
      }
      return next;
    });
  }, [disabled]);

  const selectedDispatcher = useMemo(() => {
    if (!value) return null;
    const base = value.includes('/') ? value.split('/')[0].trim() : value.trim();
    return lookup.byIdentifier.get(base) ?? null;
  }, [value, lookup]);

  const selectedEffectiveShift = useMemo(
    () => getEffectiveShift(selectedDispatcher ?? undefined, lookup.byId),
    [selectedDispatcher, lookup]
  );

  const displayLabel = useMemo(() => {
    if (isTyping) return typingValue;

    if (value && value.includes('/')) {
      const [a, b] = value.split('/').map((s) => s.trim());
      const toId = (part: string) => lookup.byIdentifier.get(part)?.id ?? part;
      return b ? `${toId(a)}/${toId(b)}` : toId(a);
    }

    if (!selectedDispatcher) return value || '';
    return selectedDispatcher.id;
  }, [selectedDispatcher, isTyping, typingValue, value, lookup]);

  const computedAriaLabel = useMemo(() => {
    if (ariaLabel) return ariaLabel;
    const assigned = displayLabel || 'Unassigned';
    if (timeSlot && column) {
      return `${timeSlot} ${column}: ${assigned}`;
    }
    return assigned;
  }, [ariaLabel, timeSlot, column, displayLabel]);

  // Keep highlighted option scrolled into view
  useEffect(() => {
    if (!isOpen || highlightedIndex === null) return;
    const el = optionRefs.current[highlightedIndex];
    if (el && el.scrollIntoView) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, highlightedIndex]);

  // Reset highlight to first valid row when options list changes while open
  useEffect(() => {
    if (!isOpen) return;
    if (flatOptions.length === 0) {
      setHighlightedIndex(null);
      return;
    }
    const first = flatOptions[0]?.label === '(None)' && flatOptions.length > 1 ? 1 : 0;
    setHighlightedIndex(first);
  }, [isOpen, flatOptions]);

  const triggerButton = (
    <button
      type="button"
      className={`dropdown-button ${value ? 'filled' : 'empty'}${isOpen ? ' open' : ''}${disabled ? ' disabled' : ''}`}
      onClick={handleButtonClick}
      tabIndex={0}
      disabled={!!disabled}
      aria-label={computedAriaLabel}
      aria-haspopup="listbox"
      aria-expanded={isOpen}
    >
      <span className="dropdown-value">{isTyping ? typingValue : displayLabel}</span>
      <span className="dropdown-arrow" aria-hidden="true">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path d="M2.5 3.75L5 6.25L7.5 3.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </button>
  );

  return (
    <div
      className={`dispatcher-dropdown ${className || ''} ${disabled ? 'disabled' : ''}`.trim()}
      ref={dropdownRef}
      onKeyDown={handleKeyDown}
    >
      <input
        ref={inputRef}
        type="text"
        value={typingValue}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: '-9999px',
          opacity: 0,
          pointerEvents: 'none',
        }}
      />

      {!isOpen && selectedDispatcher ? (
        <DispatcherTooltip
          dispatcher={selectedDispatcher}
          effectiveShift={selectedEffectiveShift}
          status={status}
          statusReason={statusReason}
        >
          {triggerButton}
        </DispatcherTooltip>
      ) : (
        triggerButton
      )}

      {isOpen && !disabled && menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            className="dropdown-options"
            role="listbox"
            style={{
              position: 'fixed',
              left: menuPosition.left,
              width: menuPosition.width,
              top: menuPosition.top,
              bottom: menuPosition.bottom,
              maxHeight: menuPosition.maxHeight,
              zIndex: 1100,
            }}
          >
            {flatOptions.length === 0 ? (
              <div className="dropdown-option disabled">
                <span>No matches</span>
              </div>
            ) : (
              flatOptions.map((opt, idx) => {
                const isSelected = value === opt.value;
                const isHighlighted = highlightedIndex === idx;
                const content = (
                  <div
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    key={opt.key}
                    role="option"
                    aria-selected={isSelected}
                    className={`dropdown-option ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                    data-index={idx}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelect(opt.value);
                    }}
                  >
                    <span>{opt.label}</span>
                  </div>
                );

                if (opt.dispatcher) {
                  return (
                    <DispatcherTooltip
                      key={opt.key}
                      dispatcher={opt.dispatcher}
                      effectiveShift={opt.effectiveShift}
                    >
                      {content}
                    </DispatcherTooltip>
                  );
                }
                return content;
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
});

DispatcherDropdown.displayName = 'DispatcherDropdown';

export default DispatcherDropdown;
