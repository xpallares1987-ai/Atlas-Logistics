/**
 * @file focusTrap.ts
 * @description Pure decision for a Tab key press inside a focus-trapped dialog.
 * @module @atlas/frontend/components/ShipmentFile/lib/focusTrap
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

/**
 * Index of the focusable item to focus on Tab / Shift+Tab, or null to let the browser move focus.
 * @param count Number of focusable items in the dialog.
 * @param activeIndex Index of the focused item, or -1 when focus is outside the dialog.
 * @param shift True for Shift+Tab.
 */
export function trapTarget(
  count: number,
  activeIndex: number,
  shift: boolean,
): number | null {
  if (count === 0) return null;
  const last = count - 1;
  if (activeIndex < 0) return shift ? last : 0;
  if (shift && activeIndex === 0) return last;
  if (!shift && activeIndex === last) return 0;
  return null;
}
