import { useEffect, useState, useCallback, useMemo } from 'react';
import { Day, Schedule, TimeSlot, Column, isCellDisabled } from '../constants';
import { ExtendedDispatcher } from '../appTypes';
import { loadDailyDetail, saveDailyDetail, type DailyDetailDoc } from '../appStorage';
import { buildDailyDetailDoc, isDailyDetailDoc, normalizeDailyDetailDoc } from '../utils/dailyDetail';
import { buildDispatcherLookup, type DispatcherLookup } from '../utils/dispatcherLookup';
import '../styles/daily-detail.css';
import SheetGrid from './SheetGrid';
import DispatcherDropdown from './DispatcherDropdown';

interface Props {
  day: Day;
  schedule: Schedule;
  dispatchers: ExtendedDispatcher[];
  lookup?: DispatcherLookup;
}

const MAIN_READ_ONLY_COLS = new Set([0]);

function formatTimeDisplay(value: string): string {
  const trimmed = (value ?? '').toString().trim();
  if (!trimmed) return '';
  if (trimmed.includes('-')) {
    return trimmed
      .split('-')
      .map((part) => {
        const digits = part.replace(/\D+/g, '');
        return digits ? digits.padStart(4, '0') : part.trim();
      })
      .join('-');
  }
  const digits = trimmed.replace(/\D+/g, '');
  return digits ? digits.padStart(4, '0') : trimmed;
}

function normalizePanelTimes(d: DailyDetailDoc): DailyDetailDoc {
  const normalizeRows = (rows: string[][]) =>
    (rows || []).map((row) => {
      if (!row) return row;
      const next = row.slice();
      next[0] = formatTimeDisplay(next[0] ?? '');
      return next;
    });

  return {
    ...d,
    stabilizer: {
      ...d.stabilizer,
      rows: normalizeRows(d.stabilizer?.rows || []),
    },
    relief: {
      ...d.relief,
      rows: normalizeRows(d.relief?.rows || []),
    },
    teletype: {
      ...d.teletype,
      rows: normalizeRows(d.teletype?.rows || []),
    },
  };
}

function DailyDetailSheet({ day, schedule, dispatchers, lookup: externalLookup }: Props) {
  const fallbackLookup = useMemo(
    () => (externalLookup ? null : buildDispatcherLookup(dispatchers)),
    [externalLookup, dispatchers]
  );
  const lookup = externalLookup ?? fallbackLookup!;

  const [doc, setDoc] = useState<DailyDetailDoc>(() =>
    normalizePanelTimes(buildDailyDetailDoc(day, schedule, dispatchers))
  );

  // Load or initialize on day/schedule/dispatchers change
  useEffect(() => {
    const freshFromSchedule = buildDailyDetailDoc(day, schedule, dispatchers);
    const saved = loadDailyDetail(day);
    if (isDailyDetailDoc(saved)) {
      const normalized = normalizeDailyDetailDoc(saved);
      setDoc(
        normalizePanelTimes({
          ...normalized,
          // Keep schedule-derived sections mirrored with the scheduler; preserve side-panel edits.
          grid: freshFromSchedule.grid,
          rosters: freshFromSchedule.rosters,
        })
      );
    } else {
      setDoc(normalizePanelTimes(freshFromSchedule));
    }
  }, [day, schedule, dispatchers]);

  const persist = useCallback((d: DailyDetailDoc) => {
    saveDailyDetail(day, d);
  }, [day]);

  const setGridCell = useCallback((rowIndex: number, colIndex: number, value: string) => {
    setDoc((prev) => {
      const next: DailyDetailDoc = {
        ...prev,
        grid: {
          headers: prev.grid.headers.slice(),
          rows: prev.grid.rows.map((r, i) => (i === rowIndex ? r.slice() : r)),
        },
      };
      next.grid.rows[rowIndex][colIndex] = value;
      persist(next);
      return next;
    });
  }, [persist]);

  const setRosterCell = useCallback((rowIndex: number, colIndex: number, value: string) => {
    setDoc((prev) => {
      const next: DailyDetailDoc = {
        ...prev,
        rosters: {
          headers: prev.rosters.headers.slice(),
          rows: prev.rosters.rows.map((r, i) => (i === rowIndex ? r.slice() : r)),
        },
      };
      while (next.rosters.rows.length <= rowIndex) {
        next.rosters.rows.push(new Array(next.rosters.headers.length).fill(''));
      }
      next.rosters.rows[rowIndex][colIndex] = value;
      persist(next);
      return next;
    });
  }, [persist]);

  const setPanelCell = useCallback(
    (panel: 'stabilizer' | 'relief' | 'teletype', rowIndex: number, colIndex: number, value: string) => {
      setDoc((prev) => {
        const cloneRows = (rows: string[][], headersLen: number) => {
          const nextRows = rows.map((row, idx) => (idx === rowIndex ? row.slice() : row));
          while (nextRows.length <= rowIndex) {
            nextRows.push(new Array(headersLen).fill(''));
          }
          nextRows[rowIndex][colIndex] = value;
          return nextRows;
        };

        const next: DailyDetailDoc =
          panel === 'stabilizer'
            ? { ...prev, stabilizer: { ...prev.stabilizer, rows: cloneRows(prev.stabilizer.rows, prev.stabilizer.headers.length) } }
            : panel === 'relief'
              ? { ...prev, relief: { ...prev.relief, rows: cloneRows(prev.relief.rows, prev.relief.headers.length) } }
              : { ...prev, teletype: { ...prev.teletype, rows: cloneRows(prev.teletype.rows, prev.teletype.headers.length) } };

        persist(next);
        return next;
      });
    },
    [persist]
  );

  // Black-out disabled MT cells in the main grid
  const mainCellClass = useCallback((r: number, c: number) => {
    if (c === 0) return 'detail-time-cell';
    const mtIndex = doc.grid.headers.indexOf('MT');
    if (c !== mtIndex) return 'detail-editable-cell';
    const slot = doc.grid.rows[r]?.[0] as TimeSlot | undefined;
    if (!slot) return 'detail-editable-cell';
    return isCellDisabled(day, slot, 'MT') ? 'detail-editable-cell disabled-mt' : 'detail-editable-cell';
  }, [doc.grid.headers, doc.grid.rows, day]);

  const colWidthsPx = useMemo(
    () => [104, ...Array.from({ length: doc.grid.headers.length - 1 }, () => 0)],
    [doc.grid.headers.length]
  );

  const paddedRosterRows = useMemo(() => {
    const targetLen = Math.max(20, doc.rosters.rows.length);
    const colCount = doc.rosters.headers.length;
    return Array.from({ length: targetLen }, (_, i) => doc.rosters.rows[i] ?? new Array(colCount).fill(''));
  }, [doc.rosters.rows, doc.rosters.headers.length]);

  return (
    <div className="daily-detail">
      <section className="detail-section" aria-label="Radio grid">
        <div className="detail-section-header">
          <h2 className="detail-section-title">Radio grid</h2>
          <span className="detail-export-cue">Excel uses the Schedule version of these sections.</span>
        </div>
        <div className="detail-grid-scroll">
          <SheetGrid
            id="main"
            headers={doc.grid.headers}
            rows={doc.grid.rows}
            readOnlyCols={MAIN_READ_ONLY_COLS}
            onChange={setGridCell}
            cellClassName={mainCellClass}
            className="detail-table detail-grid-table"
            colWidthsPx={colWidthsPx}
            renderCell={(r, c, value, change) => {
              if (c === 0) return <span>{value}</span>;
              const col = doc.grid.headers[c] as Column;
              const slot = doc.grid.rows[r]?.[0] as TimeSlot;
              const disabled = col === 'MT' && isCellDisabled(day, slot, 'MT');
              return (
                <DispatcherDropdown
                  value={value || ''}
                  dispatchers={dispatchers}
                  lookup={lookup}
                  onChange={change}
                  day={day}
                  timeSlot={slot}
                  column={col}
                  disabled={disabled}
                />
              );
            }}
          />
        </div>
      </section>

      <div className="detail-lower">
        <section className="detail-section detail-rosters" aria-label="Shift rosters">
          <div className="detail-section-header">
            <h2 className="detail-section-title">Rosters</h2>
            <span className="detail-export-cue">Excel uses the Schedule version of these sections.</span>
          </div>
          <div className="detail-grid-scroll">
            <SheetGrid
              id="rosters"
              headers={doc.rosters.headers}
              rows={paddedRosterRows}
              onChange={setRosterCell}
              cellClassName={() => 'detail-editable-cell'}
              className="detail-table detail-roster-table"
              renderCell={(r, c, value, change) => (
                <DispatcherDropdown
                  value={value || ''}
                  dispatchers={dispatchers}
                  lookup={lookup}
                  onChange={change}
                  ariaLabel={`${doc.rosters.headers[c] || 'Roster'} row ${r + 1}: ${value || 'Unassigned'}`}
                />
              )}
            />
          </div>
        </section>

        <div className="detail-side">
          <section className="detail-section" aria-label="Stabilizer">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Stabilizer</h2>
            </div>
            <table className="detail-table detail-panel-table detail-panel-table--stabilizer">
              <tbody>
                {doc.stabilizer.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="detail-time-cell">{r[0]}</td>
                    <td className="detail-editable-cell">
                      <DispatcherDropdown
                        value={r[1] || ''}
                        dispatchers={dispatchers}
                        lookup={lookup}
                        onChange={(v) => setPanelCell('stabilizer', i, 1, v)}
                        ariaLabel={`Stabilizer ${r[0]} slot 1: ${r[1] || 'Unassigned'}`}
                      />
                    </td>
                    <td className="detail-editable-cell">
                      <DispatcherDropdown
                        value={r[2] || ''}
                        dispatchers={dispatchers}
                        lookup={lookup}
                        onChange={(v) => setPanelCell('stabilizer', i, 2, v)}
                        ariaLabel={`Stabilizer ${r[0]} slot 2: ${r[2] || 'Unassigned'}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="detail-section" aria-label="Relief">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Relief</h2>
            </div>
            <table className="detail-table detail-panel-table detail-panel-table--relief">
              <tbody>
                {doc.relief.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="detail-time-cell">{r[0]}</td>
                    <td className="detail-editable-cell">
                      <DispatcherDropdown
                        value={r[1] || ''}
                        dispatchers={dispatchers}
                        lookup={lookup}
                        onChange={(v) => setPanelCell('relief', i, 1, v)}
                        ariaLabel={`Relief ${r[0]}: ${r[1] || 'Unassigned'}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="detail-section" aria-label="Teletype">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Teletype</h2>
            </div>
            <table className="detail-table detail-panel-table detail-panel-table--teletype">
              <tbody>
                {doc.teletype.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="detail-time-cell">{r[0]}</td>
                    <td className="detail-editable-cell">
                      <DispatcherDropdown
                        value={r[1] || ''}
                        dispatchers={dispatchers}
                        lookup={lookup}
                        onChange={(v) => setPanelCell('teletype', i, 1, v)}
                        ariaLabel={`Teletype ${r[0]}: ${r[1] || 'Unassigned'}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}

export default DailyDetailSheet;
