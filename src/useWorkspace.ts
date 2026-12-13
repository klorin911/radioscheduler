import { useEffect, useState, useRef } from 'react';
import { useHistory } from './useHistory';
import { readWeek, storeWeek } from './utils/weeks';
import { loadDispatchers, saveDispatchers } from './appStorage';
import type { ExtendedDispatcher } from './appTypes';
type LegacyDispatcher = Omit<ExtendedDispatcher, 'badgeNumber' | 'minimumRadioOnly'> & {
  badgeNumber?: number | string;
  wantsExtraRadio?: boolean;
  minimumRadioOnly?: boolean;
};

function normalizeDispatcher(d: LegacyDispatcher): ExtendedDispatcher {
  const copy: LegacyDispatcher = { ...d };
  if (typeof copy.badgeNumber === 'string') {
    const m = copy.badgeNumber.match(/\d+/);
    copy.badgeNumber = m ? parseInt(m[0], 10) : undefined;
  }
  if (typeof copy.wantsExtraRadio === 'boolean') {
    if (copy.wantsExtraRadio === false) copy.minimumRadioOnly = true;
    if (copy.wantsExtraRadio === true && typeof copy.minimumRadioOnly !== 'boolean')
      copy.minimumRadioOnly = false;
    delete copy.wantsExtraRadio;
  }
  if (typeof copy.minimumRadioOnly !== 'boolean') copy.minimumRadioOnly = false;
  if (copy.isTrainee !== true) {
    copy.traineeOf = undefined;
    copy.followTrainerSchedule = false;
  }
  copy.preferredChannels = copy.preferredChannels?.filter((channel) => channel !== 'RELIEF');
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
    const sa = senVal(a),
      sb = senVal(b);
    if (sa !== sb) return sa - sb;
    const ba = numBadge(a),
      bb = numBadge(b);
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

  const newRanks = new Map<ExtendedDispatcher, number>();
  for (const d of ordered) {
    const s = d.seniority;
    if (typeof s === 'number' && !Number.isNaN(s)) {
      let target = s;
      while (used.has(target)) target++;
      used.add(target);
      if (target !== s) newRanks.set(d, target);
    } else {
      while (used.has(next)) next++;
      newRanks.set(d, next);
      used.add(next);
      next++;
    }
  }

  let changed = false;
  const result = list.map((d) => {
    const assigned = newRanks.get(d);
    if (assigned == null || d.seniority === assigned) return d;
    changed = true;
    return { ...d, seniority: assigned } as ExtendedDispatcher;
  });
  return changed ? result : list;
}

export function useWorkspace() {
  const weekly = useHistory(() => readWeek());
  const week = weekly.current;
  const roster = useHistory<ExtendedDispatcher[]>(() => []);
  const { replace: loadRoster, current: dispatchers } = roster;
  const [loaded, setLoaded] = useState(false);
  const [rosterStatus, setRosterStatus] = useState('Loading…');
  const [weekError, setWeekError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const saved = useRef<ExtendedDispatcher[]>();
  useEffect(() => {
    let active = true;
    loadDispatchers()
      .then((list) => {
        if (!active) return;
        const initial = computeSeniority(list.map(normalizeDispatcher));
        saved.current = initial;
        loadRoster(initial);
        setLoaded(true);
        setRosterStatus('Saved');
      })
      .catch(() => {
        if (active) setRosterStatus('Load failed');
      });
    return () => {
      active = false;
    };
  }, [loadRoster]);
  useEffect(() => {
    if (!loaded || dispatchers === saved.current) return;
    // Native writes are serialized by the main process. Ignore obsolete acknowledgments.
    let active = true;
    saved.current = undefined;
    setRosterStatus('Saving…');
    saveDispatchers(dispatchers)
      .then(() => {
        if (active) {
          saved.current = dispatchers;
          setRosterStatus('Saved');
        }
      })
      .catch(() => {
        if (active) setRosterStatus('Not saved');
      });
    return () => {
      active = false;
    };
  }, [loaded, dispatchers, attempt]);
  useEffect(() => {
    try {
      storeWeek(week);
      setWeekError(false);
    } catch {
      setWeekError(true);
    }
  }, [week, attempt]);
  function goToWeek(start: string) {
    if (!start || start === weekly.current.start) return;
    try {
      storeWeek(weekly.current);
      const week = readWeek(start);
      weekly.replace(week);
    } catch {
      window.alert('Unable to switch weeks. Check local storage and retry.');
    }
  }
  return {
    weekly,
    roster: { ...roster, change: (next: ExtendedDispatcher[]) => roster.change(computeSeniority(next)) },
    goToWeek,
    loaded,
    saveStatus: weekError ? 'Not saved' : rosterStatus,
    retry: () => setAttempt((n) => n + 1),
  };
}
