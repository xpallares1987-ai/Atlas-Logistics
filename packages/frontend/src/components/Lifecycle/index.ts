/**
 * @file index.ts
 * @description Barrel export for ADR 0082 unified operational lifecycle UI components.
 * @module @atlas/frontend/components/Lifecycle
 */

export {
  LifecycleStepper,
  type LifecycleStepperProps,
  type LifecycleStageItem,
  type ShipmentLifecycleResponse,
} from "./Stepper";
export {
  ConvertToBookingModal,
  type ConvertToBookingModalProps,
  type ConvertibleQuoteSummary,
} from "./Modal/ConvertToBooking";
export { QuotesHandoffPanel } from "./QuotesHandoffPanel";
