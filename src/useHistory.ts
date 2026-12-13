import { useCallback, useState } from 'react';

export function useHistory<T>(initial: () => T) {
  const [state, set] = useState(() => ({ current: initial(), past: [] as T[] }));
  const replace = useCallback((current: T) => set({ current, past: [] }), []);
  const change = useCallback(
    (current: T) =>
      set((prev) =>
        prev.current === current ? prev : { current, past: [prev.current, ...prev.past].slice(0, 50) },
      ),
    [],
  );
  const undo = useCallback(
    () => set((prev) => (prev.past.length ? { current: prev.past[0], past: prev.past.slice(1) } : prev)),
    [],
  );
  return { current: state.current, canUndo: state.past.length > 0, change, undo, replace };
}
