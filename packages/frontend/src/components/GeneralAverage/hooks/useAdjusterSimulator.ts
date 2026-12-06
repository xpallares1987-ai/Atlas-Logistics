/**
 * @file useAdjusterSimulator.ts
 * @description State and deterministic York-Antwerp Rules 2016 adjustment math (contributory values, Rule XX commission, Rule XXI CMI interest, rate of contribution and per-interest apportionment).
 * @module @atlas/frontend/components/GeneralAverage/hooks
 * @see {@link docs/adr/0020-frontend-modular-decomposition.md}
 */

import { useState } from "react";

export function useAdjusterSimulator() {
  // Adjuster Simulator State
  const [simVesselSoundValue, setSimVesselSoundValue] =
    useState<number>(18500000);
  const [simVesselPartDamage, setSimVesselPartDamage] =
    useState<number>(600000);
  const [simVesselMadeGood, setSimVesselMadeGood] = useState<number>(250000);
  const [simFreightAtRisk, setSimFreightAtRisk] = useState<number>(650000);
  const [simCargoSoundValue, setSimCargoSoundValue] = useState<number>(5400000);
  const [simCargoMadeGood, setSimCargoMadeGood] = useState<number>(180000);

  const [simShipSacrifice, setSimShipSacrifice] = useState<number>(250000);
  const [simCargoSacrifice, setSimCargoSacrifice] = useState<number>(180000);
  const [simRefugeExpenses, setSimRefugeExpenses] = useState<number>(125000);
  const [simSalvageAward, setSimSalvageAward] = useState<number>(650000);
  const [simCmiInterestDays, setSimCmiInterestDays] = useState<number>(180);

  // Deterministic Calculation Logic
  const vesselCv = Math.max(
    0,
    simVesselSoundValue - simVesselPartDamage + simVesselMadeGood,
  );
  const freightCv = Math.max(0, simFreightAtRisk);
  const cargoCv = Math.max(0, simCargoSoundValue + simCargoMadeGood);
  const totalContributoryValue = vesselCv + freightCv + cargoCv;

  const ruleXxCommission = simRefugeExpenses * 0.025; // 2.5%
  const baseAllowances =
    simShipSacrifice +
    simCargoSacrifice +
    simRefugeExpenses +
    simSalvageAward +
    ruleXxCommission;
  const ruleXxiInterest = baseAllowances * 0.06 * (simCmiInterestDays / 365); // 6% annual CMI
  const totalAllowances = baseAllowances + ruleXxiInterest;

  const rateOfContribution =
    totalContributoryValue > 0
      ? (totalAllowances / totalContributoryValue) * 100
      : 0;

  // Individual Apportionment
  const vesselGrossContribution = (vesselCv * rateOfContribution) / 100;
  const vesselNetBalance = vesselGrossContribution - simVesselMadeGood;

  const freightGrossContribution = (freightCv * rateOfContribution) / 100;

  const cargoGrossContribution = (cargoCv * rateOfContribution) / 100;
  const cargoNetBalance = cargoGrossContribution - simCargoMadeGood;

  const recommendedCashDeposit = (cargoCv * (rateOfContribution + 10.0)) / 100;

  return {
    simVesselSoundValue,
    setSimVesselSoundValue,
    simVesselPartDamage,
    setSimVesselPartDamage,
    simVesselMadeGood,
    setSimVesselMadeGood,
    simFreightAtRisk,
    setSimFreightAtRisk,
    simCargoSoundValue,
    setSimCargoSoundValue,
    simCargoMadeGood,
    setSimCargoMadeGood,
    simShipSacrifice,
    setSimShipSacrifice,
    simCargoSacrifice,
    setSimCargoSacrifice,
    simRefugeExpenses,
    setSimRefugeExpenses,
    simSalvageAward,
    setSimSalvageAward,
    simCmiInterestDays,
    setSimCmiInterestDays,
    vesselCv,
    freightCv,
    cargoCv,
    totalContributoryValue,
    ruleXxCommission,
    baseAllowances,
    ruleXxiInterest,
    totalAllowances,
    rateOfContribution,
    vesselGrossContribution,
    vesselNetBalance,
    freightGrossContribution,
    cargoGrossContribution,
    cargoNetBalance,
    recommendedCashDeposit,
  };
}

export type AdjusterSimulatorState = ReturnType<typeof useAdjusterSimulator>;
