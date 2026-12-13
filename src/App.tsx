import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './styles/App.css';
import './styles/layout.css';
import './styles/manage-dispatchers.css';
import { days, Day, timeSlots, columns, TimeSlot, Column } from './constants';

import type { UpdaterState } from './updaterTypes';
import ManageDispatchers from './components/ManageDispatchers';
import ScheduleTable from './components/ScheduleTable';
import DailyDetailSheet from './components/DailyDetailSheet';
import UpdateModal from './components/UpdateModal';
import { createEmptySchedule, type DailyDetailDoc } from './appStorage';
import { cellKey, detailFor, range, dateAt, weekEdges, editCell, reschedule } from './utils/weeks';
import { radioShifts } from './solver/utils/assignmentUtils';
import { reviewWeek } from './utils/coverage';
import { useWorkspace } from './useWorkspace';
import WeekBar from './components/WeekBar';
import { buildDispatcherLookup } from './utils/dispatcherLookup';
type AppView = 'scheduler' | 'detail' | 'dispatchers';

function App() {
  const { weekly, roster, goToWeek, saveStatus, retry, loaded } = useWorkspace();
  const week = weekly.current;
  const { schedule, start } = week;
  const dispatchers = roster.current;
  const defaultTitle = `RADIO SCHEDULE ${range(start).toUpperCase()}`;
  const [notice, setNotice] = useState('');
  const [selectedDay, setSelectedDay] = useState<Day>('Monday');
  const [appView, setAppView] = useState<AppView>('scheduler');
  const [solving, setSolving] = useState(false);
  const [workbookPromptOpen, setWorkbookPromptOpen] = useState(false);
  const [workbookTitle, setWorkbookTitle] = useState('');
  const [workbookExporting, setWorkbookExporting] = useState(false);
  const [workbookExportError, setWorkbookExportError] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [installNotice, setInstallNotice] = useState<string | null>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const edges = useMemo(() => weekEdges(start), [start]);
  const dispatcherLookup = useMemo(() => buildDispatcherLookup(dispatchers, edges), [dispatchers, edges]);
  const duplicates = [...dispatcherLookup.duplicates];

  const review = useMemo(
    () => reviewWeek(schedule, dispatcherLookup, week.automatic),
    [schedule, dispatcherLookup, week.automatic],
  );
  const legacy = !week.automatic && review.totals.assigned > 0;
  const history = appView === 'dispatchers' ? roster : weekly;
  const undoLast = history.undo;
  const handleExportWeekWorkbook = useCallback(() => {
    if (duplicates.length) return;
    setWorkbookTitle(defaultTitle);
    setWorkbookExportError(null);
    setWorkbookPromptOpen(true);
  }, [defaultTitle, duplicates.length]);

  function autoSchedule(rebuild = false) {
    if (
      rebuild &&
      !window.confirm(
        `Rebuild radio and UT for ${range(start)}? This replaces all solo assignments, including manual ones. Relief, trainer pairs and daily panels stay.`,
      )
    )
      return;
    setSolving(true);
    setNotice('');
    void reschedule(week, dispatchers, edges, rebuild)
      .then((updated) => {
        const next = updated.schedule;
        const { totals } = reviewWeek(next, dispatcherLookup);
        const missing = radioShifts(next, dispatchers, edges).filter((shift) => !shift.count);
        const minimumWarning = missing.length
          ? ` · ${missing.length} shifts without radio: ${[...new Set(missing.map((s) => s.person.id))].join(', ')}`
          : '';
        let added = 0,
          removed = 0,
          changed = 0;
        for (const day of days)
          for (const time of timeSlots)
            for (const column of columns) {
              const before = schedule[day][time][column],
                after = next[day][time][column];
              if (!before && after) added++;
              else if (before && !after) removed++;
              else if (before !== after) changed++;
            }
        if (
          added + removed + changed ||
          JSON.stringify(week.automatic) !== JSON.stringify(updated.automatic) ||
          JSON.stringify(week.sundayF) !== JSON.stringify(updated.sundayF)
        )
          weekly.change(updated);
        setNotice(
          `Auto-scheduled · ${added} added${changed ? ` · ${changed} changed` : ''}${removed ? ` · ${removed} removed` : ''} · ${totals.open + totals.utility} gaps${minimumWarning}`,
        );
      })
      .catch(() => setNotice('Scheduling failed. Week unchanged.'))
      .finally(() => setSolving(false));
  }
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 9000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const confirmExportWeekWorkbook = useCallback(async () => {
    const trimmedTitle = workbookTitle.trim() || defaultTitle;
    if (!window.scheduleExportAPI?.exportWeekWorkbook) {
      setWorkbookExportError('Excel export unavailable.');
      return;
    }

    setWorkbookExporting(true);
    setWorkbookExportError(null);
    try {
      const result = await window.scheduleExportAPI.exportWeekWorkbook({
        title: trimmedTitle,
        schedule,
        dailyDetails: days.reduce(
          (result, day) => {
            result[day] = detailFor(week, day, dispatchers);
            return result;
          },
          {} as Record<Day, DailyDetailDoc>,
        ),
      });

      if (result.canceled) return;
      if (!result.success) {
        setWorkbookExportError(`Excel export failed: ${result.error || 'Unknown error'}`);
        return;
      }

      setWorkbookPromptOpen(false);
    } catch (error) {
      setWorkbookExportError(
        `Excel export failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setWorkbookExporting(false);
    }
  }, [week, schedule, dispatchers, workbookTitle, defaultTitle]);

  // Close More menu on outside click or Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  // Close More menu when switching views
  useEffect(() => {
    setMoreMenuOpen(false);
  }, [appView]);

  const exportDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!workbookPromptOpen) return;
    const dialog = exportDialog.current!;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, [workbookPromptOpen]);

  useEffect(() => {
    const exportFile = () => {
      if (!updateModalOpen && !workbookPromptOpen && loaded) handleExportWeekWorkbook();
    };
    const editable = () => document.activeElement?.matches('input,textarea,[contenteditable=true]');
    const undo = () => {
      if (editable()) {
        document.execCommand('undo');
        return;
      }
      if (!updateModalOpen && !workbookPromptOpen) {
        setNotice('');
        undoLast();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        exportFile();
      }
      if (!window.menuAPI && e.key.toLowerCase() === 'z' && !editable()) {
        e.preventDefault();
        undo();
      }
    };
    document.addEventListener('keydown', key);
    const unsubscribe = window.menuAPI?.subscribe(exportFile, undo);
    return () => {
      document.removeEventListener('keydown', key);
      unsubscribe?.();
    };
  }, [handleExportWeekWorkbook, undoLast, workbookPromptOpen, updateModalOpen, loaded]);

  // Subscribe to updater state and native menu open-dialog events
  useEffect(() => {
    const api = window.updaterAPI;
    if (!api) return;

    let active = true;
    void api.getState().then((initialState) => {
      if (active && initialState) {
        setUpdaterState(initialState);
      }
    });

    const handleState = (nextState: UpdaterState) => {
      setUpdaterState(nextState);
      if (nextState.status === 'downloaded' || nextState.status === 'downloading') {
        setDismissedUpdateVersion(null);
      }
    };

    const handleOpenDialog = () => {
      setInstallNotice(null);
      setUpdateModalOpen(true);
    };

    api.onState(handleState);
    api.onOpenDialog(handleOpenDialog);
    return () => {
      active = false;
      api.offState(handleState);
      api.offOpenDialog(handleOpenDialog);
    };
  }, []);

  const handleCheckForUpdates = useCallback(() => {
    setInstallNotice(null);
    setDismissedUpdateVersion(null);
    void window.updaterAPI?.check().then((nextState) => {
      if (nextState) setUpdaterState(nextState);
    });
  }, []);

  const handleOpenUpdateModal = useCallback(() => {
    setMoreMenuOpen(false);
    setInstallNotice(null);
    setUpdateModalOpen(true);

    const status = updaterState?.status;
    if (!status || status === 'idle' || status === 'not-available' || status === 'error') {
      void window.updaterAPI?.check().then((nextState) => {
        if (nextState) setUpdaterState(nextState);
      });
    }
  }, [updaterState?.status]);

  const handleDownloadUpdate = useCallback(() => {
    setInstallNotice(null);
    setDismissedUpdateVersion(null);
    void window.updaterAPI?.download().then((nextState) => {
      if (nextState) setUpdaterState(nextState);
    });
  }, []);

  const handleCancelDownload = useCallback(() => {
    void window.updaterAPI?.cancelDownload().then((nextState) => {
      if (nextState) setUpdaterState(nextState);
    });
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    setInstallNotice(null);
    const result = await window.updaterAPI?.install();
    if (result?.message) {
      setInstallNotice(result.message);
      setUpdateModalOpen(true);
    }
  }, []);

  const handleOpenReleasePage = useCallback((url?: string) => {
    void window.updaterAPI?.openReleasePage(url);
  }, []);

  const showUpdateBanner = Boolean(
    updaterState &&
    !updateModalOpen &&
    (updaterState.status === 'available' ||
      updaterState.status === 'downloading' ||
      updaterState.status === 'verifying' ||
      updaterState.status === 'downloaded' ||
      updaterState.status === 'installing') &&
    (updaterState.status !== 'available' ||
      dismissedUpdateVersion !== (updaterState.release?.version ?? null)),
  );

  const updateMenuLabel =
    updaterState?.status === 'downloaded' && updaterState.release
      ? `Install update (v${updaterState.release.version})`
      : updaterState?.status === 'available' && updaterState.release
        ? `Update available (v${updaterState.release.version})`
        : updaterState?.status === 'downloading'
          ? `Downloading update (${updaterState.progress?.percent ?? 0}%)`
          : 'Check for updates';

  // =============================
  // Handlers
  // =============================
  function handleChange(day: Day, time: TimeSlot, column: Column, value: string) {
    if (schedule[day][time][column] === value && !week.automatic?.[cellKey(day, time, column)]) return;
    setNotice('');
    weekly.change(editCell(week, day, time, column, value));
  }
  return (
    <div className="app">
      <header className="app-header">
        <nav className="mode-switch" aria-label="Primary navigation">
          <button
            type="button"
            className={appView === 'scheduler' ? 'active' : ''}
            aria-current={appView === 'scheduler' ? 'page' : undefined}
            onClick={() => setAppView('scheduler')}
          >
            Schedule
          </button>
          <button
            type="button"
            className={appView === 'detail' ? 'active' : ''}
            aria-current={appView === 'detail' ? 'page' : undefined}
            onClick={() => setAppView('detail')}
          >
            Daily sheet
          </button>
          <button
            type="button"
            className={appView === 'dispatchers' ? 'active' : ''}
            aria-current={appView === 'dispatchers' ? 'page' : undefined}
            onClick={() => setAppView('dispatchers')}
          >
            Dispatchers
          </button>
        </nav>

        <div className="header-toolbar">
          {saveStatus === 'Not saved' ? (
            <button className="save-error" role="alert" onClick={retry}>
              Not saved · Retry
            </button>
          ) : (
            <span className="save-status" role="status">
              {saveStatus}
            </span>
          )}
          <button
            className="btn-ghost"
            disabled={!history.canUndo}
            onClick={() => {
              undoLast();
              setNotice('');
            }}
            title="Undo last edit (Ctrl/⌘ Z)"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M8 4 3 9l5 5M4 9h8a5 5 0 0 1 5 5v2" />
            </svg>
            Undo
          </button>
          {appView === 'scheduler' && (
            <button
              className="btn-primary"
              disabled={solving || !dispatchers.length || !!duplicates.length}
              onClick={() => autoSchedule()}
              title={
                legacy
                  ? 'Keep existing assignments and fill gaps'
                  : 'Recalculate automatic assignments and keep manual edits'
              }
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M8 4q0 7-6 7 6 0 6 7 0-7 6-7-6 0-6-7ZM15 2v5m-2.5-2.5h5" />
              </svg>
              {solving ? 'Scheduling…' : 'Auto-schedule week'}
            </button>
          )}
          {appView !== 'dispatchers' && (
            <button
              className="btn-secondary"
              disabled={!loaded || !!duplicates.length}
              onClick={handleExportWeekWorkbook}
              title="Export Excel (Ctrl/⌘ S)"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 2v11m-4-4 4 4 4-4m-11 5v3h14v-3" />
              </svg>
              Export Excel
            </button>
          )}
          <div className="more-menu" ref={moreMenuRef}>
            <button
              className="btn-ghost more-menu-trigger"
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              onClick={() => setMoreMenuOpen((prev) => !prev)}
            >
              More
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path
                  d="M3 4.5L6 7.5L9 4.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {moreMenuOpen && (
              <div className="more-menu-popover" role="menu">
                <button
                  className="more-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={handleOpenUpdateModal}
                >
                  {updateMenuLabel}
                </button>
                {appView === 'scheduler' && (
                  <>
                    <div className="more-menu-divider" role="separator" />
                    <button
                      className="more-menu-item danger"
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        if (
                          window.confirm(
                            `Clear ${range(start)}? Daily panels stay.`,
                          )
                        ) {
                          weekly.change({
                            ...week,
                            schedule: createEmptySchedule(),
                            automatic: {},
                            sundayF: undefined,
                          });
                          setNotice('');
                        }
                      }}
                    >
                      Reset week
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {showUpdateBanner && updaterState ? (
        <div className="update-banner" role="status" aria-live="polite">
          <div className="update-banner-text">
            {updaterState.status === 'available' && updaterState.release
              ? `Update available: v${updaterState.release.version}`
              : updaterState.status === 'downloading'
                ? `Downloading v${updaterState.release?.version ?? ''} — ${updaterState.progress?.percent ?? 0}%`
                : updaterState.status === 'verifying'
                  ? `Verifying v${updaterState.release?.version ?? ''}…`
                  : updaterState.status === 'downloaded'
                    ? `Update v${updaterState.release?.version ?? ''} is ready to install`
                    : `Installing v${updaterState.release?.version ?? ''}…`}
          </div>
          <div className="update-banner-actions">
            {updaterState.status === 'available' ? (
              <>
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => {
                    setInstallNotice(null);
                    setUpdateModalOpen(true);
                  }}
                >
                  Details
                </button>
                {updaterState.release?.assetName ? (
                  <button className="btn-primary" type="button" onClick={handleDownloadUpdate}>
                    Download update
                  </button>
                ) : (
                  <button
                    className="btn-primary"
                    type="button"
                    onClick={() => handleOpenReleasePage(updaterState.release?.releaseUrl)}
                  >
                    Open Releases
                  </button>
                )}
                <button
                  className="btn-ghost update-banner-dismiss"
                  type="button"
                  aria-label="Dismiss update notification"
                  onClick={() => setDismissedUpdateVersion(updaterState.release?.version ?? null)}
                >
                  &times;
                </button>
              </>
            ) : updaterState.status === 'downloading' ? (
              <>
                <button className="btn-ghost" type="button" onClick={() => setUpdateModalOpen(true)}>
                  Details
                </button>
                <button className="btn-ghost" type="button" onClick={handleCancelDownload}>
                  Cancel
                </button>
              </>
            ) : updaterState.status === 'downloaded' ? (
              <>
                <button className="btn-ghost" type="button" onClick={() => setUpdateModalOpen(true)}>
                  Details
                </button>
                <button className="btn-primary" type="button" onClick={() => void handleInstallUpdate()}>
                  Restart &amp; install
                </button>
              </>
            ) : null}
          </div>
          {updaterState.status === 'downloading' ? (
            <div className="update-banner-progress" aria-hidden="true">
              <div
                className="update-banner-progress-fill"
                style={{ width: `${Math.max(0, Math.min(100, updaterState.progress?.percent ?? 0))}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {workbookPromptOpen && (
        <dialog
          ref={exportDialog}
          className="export-dialog-backdrop"
          aria-labelledby="export-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!workbookExporting) setWorkbookPromptOpen(false);
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !workbookExporting) {
              setWorkbookPromptOpen(false);
            }
          }}
        >
          <form
            className="export-dialog"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmExportWeekWorkbook();
            }}
          >
            <div className="export-dialog-header">
              <h2 id="export-dialog-title">Export Excel Schedule</h2>
              <button
                aria-label="Close"
                className="export-dialog-close"
                disabled={workbookExporting}
                type="button"
                onClick={() => setWorkbookPromptOpen(false)}
              >
                &times;
              </button>
            </div>
            <p className="export-review">
              {range(start)} · {review.totals.open} open radio · {review.totals.utility} open UT ·{' '}
              {review.totals.conflict} conflicts · {review.totals.preference} preference misses
            </p>
            <label className="export-title-field">
              <span>Workbook title</span>
              <input
                autoFocus
                disabled={workbookExporting}
                value={workbookTitle}
                onChange={(event) => setWorkbookTitle(event.target.value)}
              />
            </label>
            {workbookExportError ? (
              <div className="export-dialog-error" role="alert">
                {workbookExportError}
              </div>
            ) : null}
            <div className="export-dialog-actions">
              <button
                className="btn-ghost"
                disabled={workbookExporting}
                type="button"
                onClick={() => setWorkbookPromptOpen(false)}
              >
                Cancel
              </button>
              <button className="btn-primary" disabled={workbookExporting} type="submit">
                {workbookExporting ? 'Exporting…' : 'Export Excel'}
              </button>
            </div>
          </form>
        </dialog>
      )}

      <UpdateModal
        open={updateModalOpen}
        state={updaterState}
        installNotice={installNotice}
        onClose={() => setUpdateModalOpen(false)}
        onCheck={handleCheckForUpdates}
        onDownload={handleDownloadUpdate}
        onCancelDownload={handleCancelDownload}
        onInstall={() => void handleInstallUpdate()}
        onOpenReleasePage={handleOpenReleasePage}
      />

      {appView !== 'dispatchers' && (
        <WeekBar
          start={start}
          day={selectedDay}
          onDay={setSelectedDay}
          onWeek={(next) => {
            setNotice('');
            goToWeek(next);
          }}
          review={review}
        />
      )}
      {!!duplicates.length && (
        <div className="notice" role="alert">
          Fix duplicate IDs in Dispatchers: {duplicates.join(', ')}.
        </div>
      )}
      {legacy && !duplicates.length && appView === 'scheduler' && (
        <div className="notice" role="status">
          Older week: Auto-schedule fills gaps only.
          <button className="btn-ghost" disabled={solving || !loaded} onClick={() => autoSchedule(true)}>
            Rebuild week…
          </button>
        </div>
      )}
      {notice && appView === 'scheduler' && (
        <div className="notice notice-toast" role="status">
          {notice}
          <button className="btn-ghost" aria-label="Dismiss" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      )}
      <main className="app-main">
        {!loaded ? (
          <div className="roster-empty">
            {saveStatus === 'Load failed'
              ? 'Unable to load dispatchers. Check the roster file and reload.'
              : 'Loading dispatchers…'}
          </div>
        ) : (
          <>
            {appView === 'scheduler' && (
              <ScheduleTable
                key={start + selectedDay}
                day={selectedDay}
                date={dateAt(start, days.indexOf(selectedDay)).toLocaleDateString()}
                schedule={schedule}
                dispatchers={dispatchers}
                lookup={dispatcherLookup}
                onChange={handleChange}
                review={review.reviews[selectedDay]}
                automatic={week.automatic}
              />
            )}
            {appView === 'detail' && (
              <DailyDetailSheet
                key={start + selectedDay}
                day={selectedDay}
                doc={detailFor(week, selectedDay, dispatchers)}
                lookup={dispatcherLookup}
                counts={review.reviews[selectedDay].counts}
                editSchedule={() => setAppView('scheduler')}
                onChange={(panels) =>
                  weekly.change({ ...week, panels: { ...week.panels, [selectedDay]: panels } })
                }
              />
            )}
            {appView === 'dispatchers' && (
              <ManageDispatchers dispatchers={dispatchers} onChange={roster.change} />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
