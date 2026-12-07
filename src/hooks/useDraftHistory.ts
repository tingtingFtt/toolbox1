import { useRef, useState } from "react";
/** Coalesce one continuous input gesture; history never shares mutable nested objects. */
export function useDraftHistory<T>(initial: T) {
  const [value, render] = useState(initial),
    current = useRef(initial);
  const past = useRef<T[]>([]),
    future = useRef<T[]>([]),
    group = useRef<string>();
  const [, refresh] = useState(0);
  const set = (next: T | ((value: T) => T), key?: string) => {
    const resolved =
      typeof next === "function"
        ? (next as (value: T) => T)(current.current)
        : next;
    if (JSON.stringify(resolved) === JSON.stringify(current.current)) return;
    if (!key || key !== group.current) {
      past.current = [
        ...past.current.slice(-49),
        structuredClone(current.current),
      ];
    }
    group.current = key;
    future.current = [];
    current.current = resolved;
    render(resolved);
  };
  const reset = (next: T) => {
    current.current = structuredClone(next);
    past.current = [];
    future.current = [];
    group.current = undefined;
    render(current.current);
    refresh((x) => x + 1);
  };
  const undo = () => {
    if (!past.current.length) return;
    future.current.push(structuredClone(current.current));
    current.current = past.current.pop()!;
    group.current = undefined;
    render(current.current);
  };
  const redo = () => {
    if (!future.current.length) return;
    past.current.push(structuredClone(current.current));
    current.current = future.current.pop()!;
    group.current = undefined;
    render(current.current);
  };
  return {
    value,
    set,
    reset,
    undo,
    redo,
    canUndo: !!past.current.length,
    canRedo: !!future.current.length,
    endGroup: () => {
      group.current = undefined;
    },
  };
}
