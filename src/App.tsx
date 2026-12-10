import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './styles/App.css';
import './styles/layout.css';
import './styles/manage-dispatchers.css';
import { days, Day, Schedule, TimeSlot, Column } from './constants';

import { ExtendedDispatcher } from './appTypes';
import type { UpdaterState } from './updaterTypes';
import ManageDispatchers from './components/ManageDispatchers';
import ScheduleTable from './components/ScheduleTable';
import DailyDetailSheet from './components/DailyDetailSheet';
import UpdateModal from './components/UpdateModal';
import { loadSchedule, saveSchedule, loadDispatchers, saveDispatchers, createEmptySchedule, loadDailyDetail, type DailyDetailDoc } from './appStorage';
import { buildDailyDetailDoc, isDailyDetailDoc, normalizeDailyDetailDoc } from './utils/dailyDetail';
import { buildDispatcherLookup } from './utils/dispatcherLookup';
import { generateWeeklySchedule } from './solver/weekScheduler';
import { countSlotsPerDispatcher } from './solver/utils/scheduleOps';

const MAX_HISTORY = 50;
type AppView = 'scheduler' | 'detail' | 'dispatchers';

const DAY_LABELS: Record<Day, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
  Sunday: 'Sun',
};

type LegacyDispatcher = Omit<ExtendedDispatcher, 'badgeNumber' | 'minimumRadioOnly'> & {
  badgeNumber?: number | string;
  wantsExtraRadio?: boolean;
  minimumRadioOnly?: boolean;
};

// =============================
// Utilities
// =============================
const defaultWorkbookTitle = () => {
  const now = new Date();
  const month = now.toLocaleString('en-US', { month: 'long' }).toUpperCase();
  return `RADIO SCHEDULE ${month} ${now.getFullYear()}`;
};

function normalizeDispatcher(d: LegacyDispatcher): ExtendedDispatcher {
  const copy: LegacyDispatcher = { ...d };
  if (typeof copy.badgeNumber === 'string') {
    const m = copy.badgeNumber.match(/\d+/);
    copy.badgeNumber = m ? parseInt(m[0], 10) : undefined;
  }
  if (typeof copy.wantsExtraRadio === 'boolean') {
    if (copy.wantsExtraRadio === false) copy.minimumRadioOnly = true;
    if (copy.wantsExtraRadio === true && typeof copy.minimumRadioOnly !== 'boolean') copy.minimumRadioOnly = false;
    delete copy.wantsExtraRadio;
  }
  if (typeof copy.minimumRadioOnly !== 'boolean') copy.minimumRadioOnly = false;
  if (copy.isTrainee !== true) {
    copy.traineeOf = undefined;
    copy.followTrainerSchedule = false;
  }
  return copy as ExtendedDispatcher;
}

// Compute and normalize seniority ranks (1 = most senior).
function computeSeniority(list: ExtendedDispatcher[]): ExtendedDispatcher[] {
  if (!Array.isArray(list) || list.length === 0) return list;

  const numBadge = (d: ExtendedDispatcher): number => {
    const raw = d.badgeNumber;
    if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
    const idm = String(d.id || '').match(/\d+/);
    return idm ? parseInt(idm[0], 10) : Number.POSITIVE_INFINITY;
  };

  const senVal = (d: ExtendedDispatcher): number => {
    const s = d.seniority;
    return typeof s === 'number' && !Number.isNaN(s) ? s : Number.POSITIVE_INFINITY;
  };

  const ordered = [...list].sort((a, b) => {
    const sa = senVal(a), sb = senVal(b);
    if (sa !== sb) return sa - sb;
    const ba = numBadge(a), bb = numBadge(b);
    if (ba !== bb) return ba - bb;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  let maxSeen = 0;
  for (const d of ordered) {
    const s = d.seniority;
    if (typeof s === 'number' && !Number.isNaN(s) && s > maxSeen) maxSeen = s;
  }
  const used = new Set<number>();
  let next = maxSeen + 1;

  const newSenById = new Map<string, number>();
  for (const d of ordered) {
    const s = d.seniority;
    if (typeof s === 'number' && !Number.isNaN(s)) {
      let target = s;
      while (used.has(target)) target++;
      used.add(target);
      if (target !== s) newSenById.set(d.id, target);
    } else {
      while (used.has(next)) next++;
      newSenById.set(d.id, next);
      used.add(next);
      next++;
    }
  }

  let changed = false;
  const result = list.map((d) => {
    const assigned = newSenById.get(d.id);
    if (assigned == null || d.seniority === assigned) return d;
    changed = true;
    return { ...d, seniority: assigned } as ExtendedDispatcher;
  });
  return changed ? result : list;
}

function App() {
  // =============================
  // State
  // =============================
  const [scheduleState, setScheduleState] = useState<{ current: Schedule; past: Schedule[] }>(() => ({
    current: loadSchedule(),
    past: [],
  }));
  const schedule = scheduleState.current;
  const historyLength = scheduleState.past.length;

  const [selectedDay, setSelectedDay] = useState<Day>('Monday');
  const [dispatchers, setDispatchers] = useState<ExtendedDispatcher[]>([]);
  const [appView, setAppView] = useState<AppView>('scheduler');
  const [solving, setSolving] = useState(false);
  const [workbookPromptOpen, setWorkbookPromptOpen] = useState(false);
  const [workbookTitle, setWorkbookTitle] = useState(() => defaultWorkbookTitle());
  const [workbookExporting, setWorkbookExporting] = useState(false);
  const [workbookExportError, setWorkbookExportError] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [dispatchersLoaded, setDispatchersLoaded] = useState(false);
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [installNotice, setInstallNotice] = useState<string | null>(null);
  const scheduleRef = useRef(schedule);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const dispatcherLookup = useMemo(() => buildDispatcherLookup(dispatchers), [dispatchers]);

  const selectedDaySlotCounts = useMemo(() => {
    if (dispatchers.length === 0) return {};
    return countSlotsPerDispatcher(schedule[selectedDay], dispatchers, dispatcherLookup);
  }, [schedule, selectedDay, dispatchers, dispatcherLookup]);

  // =============================
  // Schedule state helpers (StrictMode-safe atomic updates)
  // =============================
  const applyScheduleUpdate = useCallback((producer: (prev: Schedule) => Schedule) => {
    setScheduleState((prev) => ({
      current: producer(prev.current),
      past: [prev.current, ...prev.past].slice(0, MAX_HISTORY),
    }));
  }, []);

  const undoLast = useCallback(() => {
    setScheduleState((prev) => {
      if (prev.past.length === 0) return prev;
      const [previous, ...rest] = prev.past;
      return { current: previous, past: rest };
    });
  }, []);

  const handleExportWeekWorkbook = useCallback(() => {
    setWorkbookTitle(defaultWorkbookTitle());
    setWorkbookExportError(null);
    setWorkbookPromptOpen(true);
  }, []);

  const buildWorkbookDetailPayload = useCallback(() => {
    return days.reduce((details, day) => {
      const freshFromSchedule = buildDailyDetailDoc(day, scheduleRef.current, dispatchers);
      const saved = loadDailyDetail(day);

      if (isDailyDetailDoc(saved)) {
        details[day] = normalizeDailyDetailDoc({
          ...saved,
          grid: freshFromSchedule.grid,
          rosters: freshFromSchedule.rosters,
        });
        return details;
      }

      details[day] = freshFromSchedule;
      return details;
    }, {} as Partial<Record<Day, DailyDetailDoc>>);
  }, [dispatchers]);

  const confirmExportWeekWorkbook = useCallback(async () => {
    const trimmedTitle = workbookTitle.trim() || defaultWorkbookTitle();
    if (!window.scheduleExportAPI?.exportWeekWorkbook) {
      setWorkbookExportError('Excel export is not available in this build.');
      return;
    }

    setWorkbookExporting(true);
    setWorkbookExportError(null);
    try {
      const result = await window.scheduleExportAPI.exportWeekWorkbook({
        title: trimmedTitle,
        schedule: scheduleRef.current,
        dailyDetails: buildWorkbookDetailPayload(),
      });

      if (result.canceled) return;
      if (!result.success) {
        setWorkbookExportError(`Excel export failed: ${result.error || 'Unknown error'}`);
        return;
      }

      setWorkbookPromptOpen(false);
    } catch (error) {
      setWorkbookExportError(`Excel export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setWorkbookExporting(false);
    }
  }, [buildWorkbookDetailPayload, workbookTitle]);

  // =============================
  // Effects: load/save, refs
  // =============================
  useEffect(() => {
    const loadDispatchersAsync = async () => {
      const loadedDispatchers = await loadDispatchers();
      const normalized = (loadedDispatchers || []).map(normalizeDispatcher);
      const ranked = computeSeniority(normalized);
      setDispatchers(ranked);
      setDispatchersLoaded(true);
    };
    loadDispatchersAsync();
  }, []);

  // Keep a ref of the latest schedule and persist with a short debounce
  useEffect(() => {
    scheduleRef.current = schedule;
    const timer = window.setTimeout(() => {
      saveSchedule(schedule);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [schedule]);

  // Flush latest schedule on window unload so rapid edits before close are never lost
  useEffect(() => {
    const flush = () => saveSchedule(scheduleRef.current);
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  // Save dispatchers (only after initial load to prevent overwriting)
  useEffect(() => {
    if (dispatchersLoaded) {
      saveDispatchers(dispatchers);
    }
  }, [dispatchers, dispatchersLoaded]);

  // Keep seniority updated whenever dispatchers change
  useEffect(() => {
    if (!dispatchersLoaded || dispatchers.length === 0) return;
    const ranked = computeSeniority(dispatchers);
    if (ranked !== dispatchers) {
      setDispatchers(ranked);
    }
  }, [dispatchers, dispatchersLoaded]);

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

  // Close Export dialog on Escape when not exporting
  useEffect(() => {
    if (!workbookPromptOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !workbookExporting) {
        setWorkbookPromptOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [workbookPromptOpen, workbookExporting]);

  // Listen for menu events from main
  useEffect(() => {
    const onExportWorkbook = () => {
      void handleExportWeekWorkbook();
    };

    window.ipcRenderer?.on('menu:export-workbook', onExportWorkbook);
    return () => {
      window.ipcRenderer?.off('menu:export-workbook', onExportWorkbook);
    };
  }, [handleExportWeekWorkbook]);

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
    saveSchedule(scheduleRef.current);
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
  const handleChange = useCallback((
    day: Day,
    time: TimeSlot,
    column: Column,
    value: string,
  ) => {
    applyScheduleUpdate((prev) => ({
      ...prev,
      [day]: {
        ...prev[day],
        [time]: {
          ...prev[day][time],
          [column]: value,
        },
      },
    }));
  }, [applyScheduleUpdate]);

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
            Daily detail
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
          {appView === 'scheduler' && (
            <>
              <button
                className="btn-ghost"
                type="button"
                disabled={historyLength === 0}
                onClick={undoLast}
              >
                Undo
              </button>
              <button
                className="btn-primary"
                type="button"
                disabled={solving}
                onClick={async () => {
                  setSolving(true);
                  try {
                    const newSched = await generateWeeklySchedule(schedule, dispatchers);
                    applyScheduleUpdate(() => newSched);
                  } finally {
                    setSolving(false);
                  }
                }}
              >
                {solving ? 'Scheduling…' : 'Auto-schedule week'}
              </button>
              <button
                className="btn-secondary"
                type="button"
                onClick={() => void handleExportWeekWorkbook()}
              >
                Export Excel
              </button>
            </>
          )}
          {appView === 'detail' && (
            <button
              className="btn-secondary"
              type="button"
              onClick={() => void handleExportWeekWorkbook()}
            >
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
                <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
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
                        applyScheduleUpdate(() => createEmptySchedule());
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
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => setUpdateModalOpen(true)}
                >
                  Details
                </button>
                <button className="btn-ghost" type="button" onClick={handleCancelDownload}>
                  Cancel
                </button>
              </>
            ) : updaterState.status === 'downloaded' ? (
              <>
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => setUpdateModalOpen(true)}
                >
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
        <div
          className="export-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !workbookExporting) {
              setWorkbookPromptOpen(false);
            }
          }}
        >
          <form
            className="export-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-dialog-title"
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
        </div>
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

      {appView === 'scheduler' || appView === 'detail' ? (
        <div className="day-tabs" role="group" aria-label="Day of week">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              className={d === selectedDay ? 'active' : ''}
              aria-label={d}
              aria-pressed={d === selectedDay}
              onClick={() => setSelectedDay(d)}
            >
              {DAY_LABELS[d]}
            </button>
          ))}
        </div>
      ) : null}

      <main className="app-main">
        {appView === 'scheduler' && (
          <ScheduleTable
            day={selectedDay}
            schedule={schedule}
            dispatchers={dispatchers}
            lookup={dispatcherLookup}
            onChange={handleChange}
            slotCounts={selectedDaySlotCounts}
          />
        )}

        {appView === 'detail' && (
          <DailyDetailSheet
            day={selectedDay}
            schedule={schedule}
            dispatchers={dispatchers}
            lookup={dispatcherLookup}
          />
        )}

        {appView === 'dispatchers' && (
          <ManageDispatchers
            dispatchers={dispatchers}
            onChange={setDispatchers}
          />
        )}
      </main>
    </div>
  );
}

export default App;
