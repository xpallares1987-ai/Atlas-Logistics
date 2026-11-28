/**
 * @file rail-terminal-slot.service.ts
 * @description Domain service for Intermodal Rail Terminal Slot reservation, gate-in, gate-out, and train consist wagon transshipment.
 * @module @atlas/api/modules/rail/terminal-slot-service
 */

import { db } from "../../db/index.js";
import {
  railTerminalSlots,
  railTerminals,
  railTrainConsists,
} from "../../db/schema/rail.js";
import { eq, desc } from "drizzle-orm";
import { randomUUID } from "node:crypto";

export interface CreateSlotInput {
  terminalId: string;
  trainConsistId?: string;
  transportMode?: "DRAYAGE_TRUCK" | "RAIL_WAGON" | "FEEDER_BARGE";
  direction?: "GATE_IN" | "GATE_OUT" | "TRANSSHIPMENT";
  slotTime: string;
  containerIsoCode: string;
  bookingReference: string;
  drayageHaulier?: string;
  tractorPlate?: string;
  trailerPlate?: string;
  driverName?: string;
  driverLicense?: string;
  assignedTrackOrLane?: string;
  grossMassKg?: number;
  sealNumber?: string;
  remarks?: string;
}

export interface UpdateSlotStatusInput {
  status:
    | "RESERVED"
    | "CONFIRMED"
    | "GATE_IN"
    | "LOADING_UNLOADING"
    | "GATE_OUT"
    | "CANCELLED";
  assignedTrackOrLane?: string;
  sealNumber?: string;
  remarks?: string;
}

export class RailTerminalSlotService {
  /**
   * List all terminal slots with optional terminal filtering.
   */
  static async listSlots(terminalId?: string) {
    if (terminalId) {
      return await db
        .select()
        .from(railTerminalSlots)
        .where(eq(railTerminalSlots.terminalId, terminalId))
        .orderBy(desc(railTerminalSlots.slotTime));
    }
    return await db
      .select()
      .from(railTerminalSlots)
      .orderBy(desc(railTerminalSlots.slotTime));
  }

  /**
   * Get a single slot by ID.
   */
  static async getSlotById(id: string) {
    const slots = await db
      .select()
      .from(railTerminalSlots)
      .where(eq(railTerminalSlots.id, id))
      .limit(1);
    return slots[0] ?? null;
  }

  /**
   * Reserve an intermodal terminal slot.
   */
  static async reserveSlot(input: CreateSlotInput) {
    // Validate terminal exists
    const terminal = await db
      .select()
      .from(railTerminals)
      .where(eq(railTerminals.id, input.terminalId))
      .limit(1);

    if (!terminal[0]) {
      throw new Error(`Rail terminal not found: ${input.terminalId}`);
    }

    const slotId = `slot_${randomUUID().slice(0, 12)}`;
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const slotReference = `SLOT-${new Date().getFullYear()}-${input.containerIsoCode.slice(0, 4)}-${randomSuffix}`;

    const newSlot = {
      id: slotId,
      slotReference,
      terminalId: input.terminalId,
      trainConsistId: input.trainConsistId ?? null,
      transportMode: input.transportMode ?? "DRAYAGE_TRUCK",
      direction: input.direction ?? "GATE_IN",
      slotTime: input.slotTime,
      status: "RESERVED" as const,
      containerIsoCode: input.containerIsoCode.toUpperCase(),
      bookingReference: input.bookingReference,
      drayageHaulier: input.drayageHaulier ?? null,
      tractorPlate: input.tractorPlate ?? null,
      trailerPlate: input.trailerPlate ?? null,
      driverName: input.driverName ?? null,
      driverLicense: input.driverLicense ?? null,
      assignedTrackOrLane:
        input.assignedTrackOrLane ?? "Lane 1 / Buffer Track B",
      grossMassKg: input.grossMassKg ?? 0,
      sealNumber: input.sealNumber ?? null,
      actualGateInTime: null,
      actualGateOutTime: null,
      remarks: input.remarks ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await db.insert(railTerminalSlots).values(newSlot);
    return newSlot;
  }

  /**
   * Transition slot lifecycle (GATE_IN, LOADING_UNLOADING, GATE_OUT, CANCELLED).
   */
  static async updateSlotStatus(id: string, input: UpdateSlotStatusInput) {
    const slot = await this.getSlotById(id);
    if (!slot) {
      throw new Error(`Terminal slot not found: ${id}`);
    }

    const nowIso = new Date().toISOString();
    const updateData: Partial<typeof railTerminalSlots.$inferInsert> = {
      status: input.status,
      updatedAt: nowIso,
    };

    if (input.assignedTrackOrLane !== undefined) {
      updateData.assignedTrackOrLane = input.assignedTrackOrLane;
    }
    if (input.sealNumber !== undefined) {
      updateData.sealNumber = input.sealNumber;
    }
    if (input.remarks !== undefined) {
      updateData.remarks = input.remarks;
    }

    if (input.status === "GATE_IN" && !slot.actualGateInTime) {
      updateData.actualGateInTime = nowIso;
    } else if (input.status === "GATE_OUT" && !slot.actualGateOutTime) {
      updateData.actualGateOutTime = nowIso;
    }

    await db
      .update(railTerminalSlots)
      .set(updateData)
      .where(eq(railTerminalSlots.id, id));

    return await this.getSlotById(id);
  }
}
