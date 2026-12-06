/**
 * @file types.ts
 * @description Shared Fastify request parameter, body, and WebSocket connection types for warehouse operations routes.
 * @module @atlas/routes/warehouse/types
 */

export interface TaskIdParams {
  id: string;
}

export interface CreateTaskBody {
  orderId: string;
  status?: string;
  priority?: string;
  assignedTo?: string;
}

export interface UpdateTaskStatusBody {
  status: string;
}

export interface CreateTrafficBody {
  deviceNumber: string;
  driverName?: string;
  deviceType?: string;
  status?: string;
  eta?: string;
  assignedDock?: string;
  cargoDescription?: string;
  totalWeightExpected?: number;
  expectedQuantity?: number;
  type?: string;
}

export interface UpdateTrafficBody {
  status?: string;
  assignedDock?: string;
  eta?: string;
}

export interface TrafficIdParams {
  id: string;
}

export interface TerminalScanBody {
  mode: "CROSS_DOCK" | "PUTAWAY" | "PICKING";
  barcode: string;
  taskId?: string;
}

export interface TerminalGateInBody {
  containerNumber: string;
  sealNumber: string;
  shipmentId?: string;
  inspectionPassed?: boolean;
  driverName?: string;
  tractorPlate?: string;
  remarks?: string;
}

export interface WebSocketConnection {
  socket?: {
    send: (data: string) => void;
    on: (event: string, cb: () => void) => void;
  };
  send?: (data: string) => void;
  on?: (event: string, cb: () => void) => void;
}
