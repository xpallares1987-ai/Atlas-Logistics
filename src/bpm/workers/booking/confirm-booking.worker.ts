import {
  AtlasWorker,
  AtlasWorkerJob,
  AtlasBpmnError,
} from "../../utils/worker-base.js";
import { CARRIER_REJECTION } from "../../utils/error-codes.js";

interface ConfirmBookingInput {
  shipmentId: string;
  referenceNumber: string;
  selectedCarrier: string;
  origin: string;
  destination: string;
  equipment: string;
}

interface ConfirmBookingOutput {
  bookingConfirmed: boolean;
  bookingReference: string;
  vessel: string;
  voyage: string;
  etd: string;
  eta: string;
}

/**
 * Confirms a booking with the carrier.
 *
 * No carrier booking API (INTTRA, CargoSmart, carrier DCSA booking) is wired
 * to this worker yet. Instead of inventing a vessel, voyage and booking
 * reference (audit 2026-12-08, M4) it raises CARRIER_REJECTION so the process
 * takes its manual follow-up path and the shipment is left untouched.
 */
class ConfirmBookingWorker extends AtlasWorker<
  ConfirmBookingInput,
  ConfirmBookingOutput
> {
  readonly taskType = "atlas.booking.confirm";

  async execute(
    job: AtlasWorkerJob<ConfirmBookingInput>,
  ): Promise<ConfirmBookingOutput> {
    const { referenceNumber, selectedCarrier } = job.variables;

    throw new AtlasBpmnError(
      CARRIER_REJECTION,
      `No booking API is connected for carrier ${selectedCarrier}; booking ${referenceNumber} must be confirmed manually`,
    );
  }
}

export const confirmBookingWorker = new ConfirmBookingWorker();
