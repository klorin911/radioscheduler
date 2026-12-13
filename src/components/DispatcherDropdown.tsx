import { useState, useRef, useId, useLayoutEffect, useMemo, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { choices, type Review, type SlotContext, type Issue } from '../utils/coverage';
import { resolveParticipants, type DispatcherLookup } from '../utils/dispatcherLookup';
import DispatcherTooltip from './DispatcherTooltip';
import '../styles/dispatcher-dropdown.css';

interface Props {
  value: string;
  label: string;
  lookup: DispatcherLookup;
  counts: Review['counts'];
  slot?: SlotContext;
  issue?: Issue;
  reason?: string;
  automatic?: boolean;
  onChange: (value: string) => void;
}

// Keep native tab order; arrow navigation also works across disabled MT cells.
function move(trigger: HTMLButtonElement, key: string) {
  const row = trigger.closest('tr');
  const col = trigger.closest('td')?.cellIndex;
  const section = row?.parentElement as HTMLTableSectionElement | null;
  if (!section || !row || col === undefined) return;
  const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  const dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
  for (let i = 1; i <= Math.max(section.rows.length, row.cells.length); i++) {
    const cell = section.rows[row.sectionRowIndex + i * dy]?.cells[col + i * dx];
    if (!cell) return;
    const next = cell.querySelector<HTMLButtonElement>('button:not(:disabled)');
    if (next) {
      next.focus();
      return;
    }
  }
}

export default function DispatcherDropdown({
  value,
  label,
  lookup,
  counts,
  slot,
  issue,
  reason,
  automatic,
  onChange,
}: Props) {
  const [query, setQuery] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useId();
  const open = query !== null;
  const options = useMemo(() => (open ? choices(lookup, counts, slot) : []), [open, lookup, counts, slot]);
  const term = query?.trim().toLowerCase();
  const filtered = term
    ? options.filter((o) => `${o.value} ${o.name}`.toLowerCase().includes(term))
    : options;
  const active = filtered[index];
  const person = value ? resolveParticipants(value, lookup)[0] : undefined;
  const close = () => {
    setQuery(null);
    trigger.current?.focus({ preventScroll: true });
  };
  function select(i: number) {
    const item = filtered[i];
    if (!item || item.blocked) return;
    if (item.value !== value) {
      if (item.group === 2 && !window.confirm(`${item.hint}. Assign ${item.value} anyway?`)) return;
      onChange(item.value);
    }
    close();
  }
  useLayoutEffect(() => {
    if (!open) return;
    const el = menu.current!;
    const anchor = trigger.current!;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const above = r.top > innerHeight - r.bottom && innerHeight - r.bottom < 380;
      el.style.left = `${Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left))}px`;
      el.style.top = above ? 'auto' : `${r.bottom + 3}px`;
      el.style.bottom = above ? `${innerHeight - r.top + 3}px` : 'auto';
      el.style.maxHeight = `${Math.min(385, (above ? r.top : innerHeight - r.bottom) - 12)}px`;
    };
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) setQuery(null);
    };
    place();
    el.querySelector('input')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open) document.getElementById(`${list}-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [index, open, list, query]);
  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.startsWith('Arrow')) move(e.currentTarget, e.key);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (value) onChange('');
    } else if (e.key.length === 1 && e.key !== ' ') {
      setIndex(0);
      setQuery(e.key);
    } else return;
    e.preventDefault();
  }
  const button = (
    <button
      type="button"
      ref={trigger}
      className={`dropdown-button ${issue ?? ''}`}
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-label={`${label}: ${value || 'Unassigned'}${reason ? `, ${reason}` : ''}`}
      onClick={() => {
        setIndex(0);
        setQuery(open ? null : '');
      }}
      onKeyDown={keyDown}
    >
      {issue === 'conflict' && (
        <span className="cell-symbol" aria-hidden>
          !
        </span>
      )}
      <span className="cell-id">
        {value || (
          <span className="add-cell" aria-hidden>
            +
          </span>
        )}
      </span>
      {issue === 'adjustment' && (
        <svg className="cell-symbol" aria-hidden="true" width="12" height="12" viewBox="0 0 16 16"
          fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 4v4l2.5 1.5" />
        </svg>
      )}
      {issue === 'preference' && (
        <span className="cell-symbol" aria-hidden>
          △
        </span>
      )}
    </button>
  );
  return (
    <>
      <DispatcherTooltip
        dispatcher={person}
        hidden={open}
        status={issue === 'conflict' ? 'error' : issue === 'adjustment' ? 'info' : 'warning'}
        statusReason={reason}
      >
        {button}
      </DispatcherTooltip>
      {open &&
        createPortal(
          <div
            className="picker"
            ref={menu}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                e.preventDefault();
                close();
              }
              if (e.key === 'Tab') close();
            }}
          >
            <div className="picker-heading">
              <strong>{label}</strong>
              {automatic && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    onChange(value);
                    close();
                  }}
                >
                  Keep on rerun
                </button>
              )}
              {value && (
                <button
                  type="button"
                  className="btn-ghost"
                  tabIndex={-1}
                  title="Delete clears this assignment from the grid"
                  onClick={() => {
                    onChange('');
                    close();
                  }}
                >
                  Clear {value}
                </button>
              )}
            </div>
            {value && reason && <div className={`picker-reason ${issue}`}>{reason}</div>}
            <input
              role="combobox"
              aria-label="Search dispatchers by name or ID"
              aria-autocomplete="list"
              aria-controls={list}
              aria-expanded="true"
              aria-activedescendant={active ? `${list}-${index}` : undefined}
              placeholder="Search name or ID…"
              value={query}
              onChange={(e) => {
                setIndex(0);
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setIndex((i) =>
                    Math.max(0, Math.min(filtered.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))),
                  );
                } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  select(index);
                }
              }}
            />
            <div className="picker-list" role="listbox" aria-label="Dispatcher choices" id={list}>
              {filtered.map((o, i) => (
                <div key={o.value} role="presentation">
                  {filtered[i - 1]?.group !== o.group && (
                    <div className="picker-group">
                      {
                        [
                          'Recommended',
                          slot ? 'Available' : 'Dispatchers',
                          'Check availability',
                        ][o.group]
                      }
                    </div>
                  )}
                  <div
                    role="option"
                    id={`${list}-${i}`}
                    aria-selected={value === o.value}
                    aria-disabled={o.blocked}
                    className={`picker-option ${i === index ? 'highlighted' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => select(i)}
                  >
                    <span>
                      <b>{o.value}</b> {o.name}
                    </span>
                    <small>
                      {o.shift ? `Shift ${o.shift} · ` : ''}
                      {o.load} {o.load === 1 ? 'slot' : 'slots'}
                    </small>
                    {o.hint && (
                      <small className={`hint group-${o.group}`}>
                        {o.hint}
                        {o.group === 2 && !o.blocked ? ' · Override…' : ''}
                      </small>
                    )}
                  </div>
                </div>
              ))}
              {!filtered.length && (
                <div className="picker-group" role="status">
                  {options.length ? 'No matching dispatchers' : 'No dispatchers yet.'}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
