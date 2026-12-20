/**
 * @file useDebouncedValue.ts
 * @description Returns a value that follows its input after a quiet period.
 * @module @atlas/frontend/components/ShipmentFile/lib/useDebouncedValue
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useEffect, useState } from "react";

/** @param value Fast-changing input. @param delayMs Quiet period before the output updates. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
