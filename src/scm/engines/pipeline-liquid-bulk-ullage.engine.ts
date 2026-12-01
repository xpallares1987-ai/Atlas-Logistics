/**
 * @file pipeline-liquid-bulk-ullage.engine.ts
 * @description Autonomous Cross-Border Pipeline & Bulk Liquid Ullage Telemetry Engine.
 * Implements API MPMS (Manual of Petroleum Measurement Standards) and ASTM D1250 (Table 54B):
 * Tank dip sounding, observed volume (TOV/GOV), temperature volume correction factor (VCF/CTL @ 15°C),
 * Gross Standard Volume (GSV), metric tons in air, and statutory transit loss tolerance checks (±0.5%).
 * @module @atlas/scm/engines/pipeline-liquid-bulk-ullage
 * @see {@link docs/adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md}
 */

// ============================================================================
// 1. DOMAIN INTERFACES & CATALOGS
// ============================================================================

export type LiquidCommodityGroup =
  | "CRUDE_OIL"
  | "GASOLINE"
  | "DIESEL_GASOIL"
  | "JET_A1_KEROSENE"
  | "BIOFUEL_ETHANOL"
  | "CHEMICAL_METHANOL";

export interface CommodityThermalCoefficients {
  group: LiquidCommodityGroup;
  name: string;
  defaultDensityKgM3: number; // Density @ 15°C in kg/m3
  k0: number; // ASTM D1250 Table 54B coefficient
  k1: number; // ASTM D1250 Table 54B coefficient
  airBuoyancyCorrectionKgM3: number; // Standard 1.1 kg/m3 air displacement deduction
}

export const COMMODITY_COEFFICIENTS: Record<
  LiquidCommodityGroup,
  CommodityThermalCoefficients
> = {
  CRUDE_OIL: {
    group: "CRUDE_OIL",
    name: "General Crude Petroleum",
    defaultDensityKgM3: 855.0,
    k0: 613.9723,
    k1: 0.0,
    airBuoyancyCorrectionKgM3: 1.1,
  },
  GASOLINE: {
    group: "GASOLINE",
    name: "Motor Gasoline (Euro 95/98)",
    defaultDensityKgM3: 745.0,
    k0: 346.4228,
    k1: 0.43884,
    airBuoyancyCorrectionKgM3: 1.1,
  },
  DIESEL_GASOIL: {
    group: "DIESEL_GASOIL",
    name: "Ultra-Low Sulfur Diesel (ULSD)",
    defaultDensityKgM3: 840.0,
    k0: 594.5418,
    k1: 0.0,
    airBuoyancyCorrectionKgM3: 1.1,
  },
  JET_A1_KEROSENE: {
    group: "JET_A1_KEROSENE",
    name: "Aviation Turbine Fuel Jet A-1",
    defaultDensityKgM3: 800.0,
    k0: 594.5418,
    k1: 0.0,
    airBuoyancyCorrectionKgM3: 1.1,
  },
  BIOFUEL_ETHANOL: {
    group: "BIOFUEL_ETHANOL",
    name: "Denatured Anhydrous Ethanol",
    defaultDensityKgM3: 790.0,
    k0: 346.4228,
    k1: 0.43884,
    airBuoyancyCorrectionKgM3: 1.1,
  },
  CHEMICAL_METHANOL: {
    group: "CHEMICAL_METHANOL",
    name: "Pure Methanol Feedstock",
    defaultDensityKgM3: 792.0,
    k0: 346.4228,
    k1: 0.43884,
    airBuoyancyCorrectionKgM3: 1.1,
  },
};

export interface BondedShoreTank {
  tankId: string; // e.g. "TK-101", "TK-102"
  terminalCode: string; // UN/LOCODE e.g. "ESBCN" (Barcelona Port)
  customsBondedWarehouseCode: string; // e.g. "ESA080001BOND"
  commodityGroup: LiquidCommodityGroup;
  tankHeightMm: number; // Total reference height from datum plate
  maxCapacityM3: number; // Gross tank volumetric capacity
  strappingLitersPerMm: number; // Volumetric constant (or nominal slope)
  currentObservedDepthMm: number;
  currentObservedTempC: number;
  currentFreeWaterDepthMm: number;
}

export interface TankDipReading {
  tankId: string;
  soundingDepthMm: number; // Liquid depth from datum plate
  referenceHeightMm: number;
  freeWaterMm: number;
  observedTempC: number;
  densityAt15CKgM3: number;
}

export interface GsvCalculationResult {
  tankId: string;
  commodityGroup: LiquidCommodityGroup;
  tovM3: number; // Total Observed Volume
  freeWaterM3: number;
  govM3: number; // Gross Observed Volume (TOV - Free Water)
  observedTempC: number;
  deltaTC: number; // (Observed Temp - 15°C)
  vcf: number; // Volume Correction Factor (ASTM D1250)
  gsvM3: number; // Gross Standard Volume at 15°C
  massVacuumMetricTons: number;
  massAirMetricTons: number; // Fiscal Weight for Customs/Excise
}

export interface PipelineBatchReconciliation {
  batchId: string;
  pipelineSegment: string;
  commodityGroup: LiquidCommodityGroup;
  manifestedGsvM3: number;
  manifestedMetricTons: number;
  receivedGsvM3: number;
  receivedMetricTons: number;
  varianceVolumeM3: number;
  variancePercent: number; // (Received - Manifested) / Manifested * 100
  statutoryTolerancePercent: number; // Standard ±0.5%
  reconciliationStatus:
    "WITHIN_TOLERANCE" | "EXCESS_LOSS_AUDIT" | "EXCESS_GAIN_AUDIT";
  exciseDutyPayableEur?: number;
  outboxAlertDirectives: string[];
}

// ============================================================================
// 2. CORE ENGINE IMPLEMENTATION
// ============================================================================

export class PipelineLiquidBulkUllageEngine {
  private tanks: Map<string, BondedShoreTank> = new Map();

  constructor(initialTanks?: BondedShoreTank[]) {
    if (initialTanks) {
      for (const tank of initialTanks) {
        this.tanks.set(tank.tankId, { ...tank });
      }
    }
  }

  public registerTank(tank: BondedShoreTank): void {
    this.tanks.set(tank.tankId, { ...tank });
  }

  public getTank(tankId: string): BondedShoreTank | undefined {
    return this.tanks.get(tankId);
  }

  public listTanks(): BondedShoreTank[] {
    return Array.from(this.tanks.values());
  }

  /**
   * Calculates the Volume Correction Factor (VCF) according to ASTM D1250 / API MPMS Chapter 11.1 (Table 54B).
   * @param density15C Density at 15°C in kg/m3
   * @param observedTempC Observed liquid temperature in Celsius
   * @param commodity Group for coefficient lookup
   */
  public calculateVcf(
    density15C: number,
    observedTempC: number,
    commodity: LiquidCommodityGroup,
  ): number {
    const coeff = COMMODITY_COEFFICIENTS[commodity];
    if (!coeff) {
      throw new Error(`Unsupported commodity group: ${commodity}`);
    }

    const deltaT = observedTempC - 15.0;
    if (Math.abs(deltaT) < 0.001) {
      return 1.0;
    }

    // Thermal expansion coefficient alpha15 = (K0 / rho15^2) + (K1 / rho15)
    const alpha15 =
      coeff.k0 / (density15C * density15C) + coeff.k1 / density15C;

    // ASTM D1250 exponential formula: VCF = exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT))
    const exponent = -alpha15 * deltaT * (1.0 + 0.8 * alpha15 * deltaT);
    const vcf = Math.exp(exponent);

    // Round to 5 decimal places per standard ASTM 54B formatting
    return Math.round(vcf * 100000) / 100000;
  }

  /**
   * Evaluates tank dip sounding and computes Gross Standard Volume (GSV) and Mass in Air.
   */
  public calculateTankGsv(
    reading: TankDipReading,
    commodity: LiquidCommodityGroup,
  ): GsvCalculationResult {
    const tank = this.tanks.get(reading.tankId);
    const strappingLiters = tank ? tank.strappingLitersPerMm : 50.0; // default 50 L/mm if unspecified

    // 1. Total Observed Volume (TOV)
    const tovM3 =
      Math.round(((reading.soundingDepthMm * strappingLiters) / 1000) * 1000) /
      1000;

    // 2. Free Water Volume (FW)
    const freeWaterM3 =
      Math.round(((reading.freeWaterMm * strappingLiters) / 1000) * 1000) /
      1000;

    // 3. Gross Observed Volume (GOV)
    const govM3 = Math.max(0, Math.round((tovM3 - freeWaterM3) * 1000) / 1000);

    // 4. Volume Correction Factor (VCF)
    const vcf = this.calculateVcf(
      reading.densityAt15CKgM3,
      reading.observedTempC,
      commodity,
    );

    // 5. Gross Standard Volume (GSV @ 15°C)
    const gsvM3 = Math.round(govM3 * vcf * 1000) / 1000;

    // 6. Mass in Vacuum: GSV * density15C / 1000 (Metric Tons)
    const massVacuumMetricTons =
      Math.round(((gsvM3 * reading.densityAt15CKgM3) / 1000) * 1000) / 1000;

    // 7. Mass in Air (Weight in Air WCF): GSV * (density15C - 1.1) / 1000
    const massAirMetricTons =
      Math.round(((gsvM3 * (reading.densityAt15CKgM3 - 1.1)) / 1000) * 1000) /
      1000;

    return {
      tankId: reading.tankId,
      commodityGroup: commodity,
      tovM3,
      freeWaterM3,
      govM3,
      observedTempC: reading.observedTempC,
      deltaTC: Math.round((reading.observedTempC - 15.0) * 10) / 10,
      vcf,
      gsvM3,
      massVacuumMetricTons,
      massAirMetricTons,
    };
  }

  /**
   * Reconciles dispatched vs. received pipeline or B/L cargo batch,
   * enforcing the statutory ±0.5% tolerance threshold.
   */
  public reconcileBatch(
    batchId: string,
    pipelineSegment: string,
    commodity: LiquidCommodityGroup,
    manifestedGsvM3: number,
    manifestedMetricTons: number,
    receivedGsvM3: number,
    receivedMetricTons: number,
    statutoryTolerancePercent: number = 0.5,
  ): PipelineBatchReconciliation {
    const varianceVolumeM3 =
      Math.round((receivedGsvM3 - manifestedGsvM3) * 1000) / 1000;
    const variancePercent =
      manifestedGsvM3 > 0
        ? Math.round((varianceVolumeM3 / manifestedGsvM3) * 10000) / 100
        : 0;

    const outboxAlertDirectives: string[] = [];
    let reconciliationStatus: PipelineBatchReconciliation["reconciliationStatus"] =
      "WITHIN_TOLERANCE";
    let exciseDutyPayableEur = 0;

    if (variancePercent < -statutoryTolerancePercent) {
      reconciliationStatus = "EXCESS_LOSS_AUDIT";
      const excessLossM3 =
        Math.abs(varianceVolumeM3) -
        manifestedGsvM3 * (statutoryTolerancePercent / 100);
      // Rough EU hydrocarbon excise rate benchmark (€0.45/L = €450/m3)
      exciseDutyPayableEur = Math.round(excessLossM3 * 450 * 100) / 100;

      outboxAlertDirectives.push(
        `STATUTORY EXCESS LOSS DETECTED: Batch ${batchId} lost ${Math.abs(variancePercent)}% (${Math.abs(varianceVolumeM3)} m3), exceeding legal tolerance limit of ±${statutoryTolerancePercent}%.`,
      );
      outboxAlertDirectives.push(
        `Excise Duty Penalty Assessment: Potential liability of €${exciseDutyPayableEur.toLocaleString()} for unmanifested shrinkage.`,
      );
    } else if (variancePercent > statutoryTolerancePercent) {
      reconciliationStatus = "EXCESS_GAIN_AUDIT";
      outboxAlertDirectives.push(
        `APPARENT GAIN WARNING: Batch ${batchId} gained +${variancePercent}% (+${varianceVolumeM3} m3). Audit line packing, water ingress, or meter prover calibration.`,
      );
    }

    return {
      batchId,
      pipelineSegment,
      commodityGroup: commodity,
      manifestedGsvM3,
      manifestedMetricTons,
      receivedGsvM3,
      receivedMetricTons,
      varianceVolumeM3,
      variancePercent,
      statutoryTolerancePercent,
      reconciliationStatus,
      exciseDutyPayableEur:
        exciseDutyPayableEur > 0 ? exciseDutyPayableEur : undefined,
      outboxAlertDirectives,
    };
  }
}
