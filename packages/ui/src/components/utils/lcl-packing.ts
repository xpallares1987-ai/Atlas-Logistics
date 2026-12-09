/**
 * @file lcl-packing.ts
 * @description Types, catalog constants, and deterministic 3D bin-packing helper for LCL container consolidation.
 * @module @atlas/ui/components/utils
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export interface PackedItem {
  id: string;
  clientId: string;
  clientName: string;
  color: string;
  x: number;
  y: number;
  z: number;
  length: number;
  width: number;
  height: number;
  weight: number;
  isStacked: boolean;
}

export interface ContainerSpec {
  id: string;
  name: string;
  length: number; // meters
  width: number;
  height: number;
  maxWeight: number; // tons
  volume: number; // cubic meters
}

export interface CargoType {
  id: string;
  name: string;
  length: number;
  width: number;
  height: number;
  weight: number;
  color: string;
}

export interface LclCargoItem {
  id: string;
  clientId: string;
  clientName: string;
  typeId: string;
}

export interface MasterContainer {
  id: string;
  specId: string;
  route: string;
  assignedCargoIds: string[];
}

export interface LclPackingResult {
  items: PackedItem[];
  totalWeight: number;
  itemsPacked: number;
  leftOut: number;
  volUtilPercent: number;
  weightUtilPercent: number;
  cogDeviationPercent: number;
  isCenterHeavy: boolean;
}

export const CONTAINER_SPECS: ContainerSpec[] = [
  {
    id: "20ft",
    name: "20ft Dry Van",
    length: 5.9,
    width: 2.35,
    height: 2.39,
    maxWeight: 28.0,
    volume: 33.2,
  },
  {
    id: "40ft",
    name: "40ft Dry Van",
    length: 12.03,
    width: 2.35,
    height: 2.39,
    maxWeight: 26.5,
    volume: 67.7,
  },
];

export const CARGO_TYPES: Record<string, CargoType> = {
  "euro-pallet": {
    id: "euro-pallet",
    name: "Palet Euro",
    length: 1.2,
    width: 0.8,
    height: 1.4,
    weight: 0.8,
    color: "#3b82f6",
  },
  "ind-pallet": {
    id: "ind-pallet",
    name: "Palet Industrial",
    length: 1.2,
    width: 1.0,
    height: 1.4,
    weight: 1.0,
    color: "#f59e0b",
  },
  "paper-roll": {
    id: "paper-roll",
    name: "Bobina Papel",
    length: 1.2,
    width: 1.2,
    height: 1.5,
    weight: 1.6,
    color: "#10b981",
  },
  "heavy-box": {
    id: "heavy-box",
    name: "Caja Pesada",
    length: 1.0,
    width: 1.0,
    height: 1.0,
    weight: 2.0,
    color: "#ec4899",
  },
};

export const INITIAL_POOL: LclCargoItem[] = [
  {
    id: "itm-1",
    clientId: "c1",
    clientName: "TechCorp",
    typeId: "euro-pallet",
  },
  {
    id: "itm-2",
    clientId: "c1",
    clientName: "TechCorp",
    typeId: "euro-pallet",
  },
  {
    id: "itm-3",
    clientId: "c1",
    clientName: "TechCorp",
    typeId: "euro-pallet",
  },
  {
    id: "itm-4",
    clientId: "c2",
    clientName: "GlobalMach",
    typeId: "heavy-box",
  },
  {
    id: "itm-5",
    clientId: "c2",
    clientName: "GlobalMach",
    typeId: "heavy-box",
  },
  {
    id: "itm-6",
    clientId: "c3",
    clientName: "PrintSolutions",
    typeId: "paper-roll",
  },
  {
    id: "itm-7",
    clientId: "c3",
    clientName: "PrintSolutions",
    typeId: "paper-roll",
  },
  {
    id: "itm-8",
    clientId: "c4",
    clientName: "RetailPlus",
    typeId: "ind-pallet",
  },
  {
    id: "itm-9",
    clientId: "c4",
    clientName: "RetailPlus",
    typeId: "ind-pallet",
  },
  {
    id: "itm-10",
    clientId: "c4",
    clientName: "RetailPlus",
    typeId: "ind-pallet",
  },
  {
    id: "itm-11",
    clientId: "c4",
    clientName: "RetailPlus",
    typeId: "ind-pallet",
  },
];

export function calculateContainerPacking(
  activeAssignedItems: LclCargoItem[],
  activeSpec: ContainerSpec,
): LclPackingResult {
  const packedItems: PackedItem[] = [];
  let currentX = 0.1;
  let currentY = 0.1;
  let rowMaxLength = 0;
  let totalWeight = 0;
  let itemsPacked = 0;

  for (const item of activeAssignedItems) {
    const type = CARGO_TYPES[item.typeId];
    if (totalWeight + type.weight > activeSpec.maxWeight) continue; // Exceeds weight

    let zPos = 0;
    let isStacked = false;
    let underItem: PackedItem | undefined = undefined;

    // Try Double Stacking
    if (type.height * 2 <= activeSpec.height) {
      underItem = packedItems.find(
        (p) =>
          p.z === 0 &&
          p.length >= type.length &&
          p.width >= type.width &&
          p.height + type.height <= activeSpec.height &&
          !packedItems.some(
            (top) =>
              Math.abs(top.x - p.x) < 0.01 &&
              Math.abs(top.y - p.y) < 0.01 &&
              top.z > 0,
          ),
      );
      if (underItem) {
        zPos = underItem.height;
        isStacked = true;
      }
    }

    let placeX = currentX;
    let placeY = currentY;

    if (!isStacked) {
      if (packedItems.length > 0) {
        if (currentY + type.width > activeSpec.width) {
          currentX += rowMaxLength;
          currentY = 0.1;
          rowMaxLength = 0;
          placeX = currentX;
          placeY = currentY;
        }
      }
      if (currentX + type.length > activeSpec.length) {
        continue; // Won't fit
      }
    } else {
      placeX = underItem!.x;
      placeY = underItem!.y;
    }

    packedItems.push({
      id: item.id,
      clientId: item.clientId,
      clientName: item.clientName,
      color: type.color,
      x: placeX,
      y: placeY,
      z: zPos,
      length: type.length,
      width: type.width,
      height: type.height,
      weight: type.weight,
      isStacked,
    });

    totalWeight += type.weight;
    itemsPacked++;

    if (!isStacked) {
      currentY += type.width;
      rowMaxLength = Math.max(rowMaxLength, type.length);
    }
  }

  const packedVolume = packedItems.reduce(
    (acc, p) => acc + p.length * p.width * p.height,
    0,
  );
  const volUtilPercent = Math.min(
    (packedVolume / activeSpec.volume) * 100,
    100,
  );
  const weightUtilPercent = (totalWeight / activeSpec.maxWeight) * 100;

  let sumWeightedX = 0;
  packedItems.forEach((p) => (sumWeightedX += (p.x + p.length / 2) * p.weight));
  const cogX =
    itemsPacked > 0 ? sumWeightedX / totalWeight : activeSpec.length / 2;
  const cogDeviationPercent =
    ((cogX - activeSpec.length / 2) / (activeSpec.length / 2)) * 100;

  return {
    items: packedItems,
    totalWeight,
    itemsPacked,
    leftOut: activeAssignedItems.length - itemsPacked,
    volUtilPercent,
    weightUtilPercent,
    cogDeviationPercent,
    isCenterHeavy: Math.abs(cogDeviationPercent) > 15,
  };
}
