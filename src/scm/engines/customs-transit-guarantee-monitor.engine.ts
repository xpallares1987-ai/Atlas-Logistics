/**
 * @file customs-transit-guarantee-monitor.engine.ts
 * @description Autonomous Customs Transit Guarantee Balance & Comprehensive Bond Quota Monitor.
 * Implements EU Union Customs Code (UCC Regulation 952/2013, Art. 89-98) & NCTS Phase 5 standards:
 * Potential customs debt calculation (Duty + VAT + Excise), real-time GRN reservation/release,
 * and quota exhaustion alerts (80% warning, 100% lockout).
 * @module @atlas/scm/engines/customs-transit-guarantee-monitor
 * @see {@link docs/adr/0068-autonomous-customs-transit-guarantee-balance-monitor.md}
 */

// ============================================================================
// 1. DOMAIN TYPES & CONSTANTS
// ============================================================================

export type GuaranteeType =
  | "COMPREHENSIVE" // UCC Art. 95 Comprehensive guarantee (Code 1)
  | "INDIVIDUAL_VOUCHER" // UCC Art. 92 Individual guarantee voucher (Code 4)
  | "GUARANTEE_WAIVER"; // UCC Art. 95(2) Guarantee waiver for authorized operators (Code 0)

export type QuotaStatus = "NORMAL" | "WARNING_THRESHOLD" | "EXHAUSTED_LOCKOUT";

export interface GuaranteeAccount {
  grn: string; // Guarantee Reference Number, e.g. "26ES0000012345678"
  guaranteeType: GuaranteeType;
  holderEori: string;
  suretyProviderName: string;
  currency: string; // Typically "EUR"
  referenceAmount: number; // e.g. 1000000 EUR
  currentReservedAmount: number;
  guaranteeOfficeLocode: string; // e.g. "ES002801" (Madrid Customs)
  validUntil: string;
  isActive: boolean;
}

export interface TransitConsignmentItem {
  hsCode: string; // 6 to 10 digits
  description: string;
  cifValueEur: number;
  customsDutyRatePercent?: number; // e.g. 6.5
  importVatRatePercent?: number; // e.g. 21.0
  exciseDutyEur?: number; // e.g. 450.00
  isSensitiveGood?: boolean; // Higher risk goods (alcohol, tobacco)
}

export interface PotentialDebtBreakdown {
  cifTotalEur: number;
  customsDutyEur: number;
  importVatEur: number;
  exciseDutyEur: number;
  totalPotentialDebtEur: number;
  statutoryDefaultApplied: boolean;
}

export interface TransitReservationRecord {
  reservationId: string;
  mrn: string; // Movement Reference Number (18 chars, e.g., "26ES000001234567T1")
  grn: string;
  potentialDebtEur: number;
  reservedAt: string;
  releasedAt?: string;
  status: "ACTIVE_IN_TRANSIT" | "DISCHARGED_RELEASED" | "CALL_ON_GUARANTEE";
}

export interface GuaranteeLedgerEvaluation {
  grn: string;
  referenceAmountEur: number;
  totalReservedInTransitEur: number;
  availableBalanceEur: number;
  utilizationRatePercent: number;
  quotaStatus: QuotaStatus;
  activeTransitMovementsCount: number;
  alertDirectives: string[];
}

export interface ReservationResult {
  success: boolean;
  reservation?: TransitReservationRecord;
  ledger: GuaranteeLedgerEvaluation;
  rejectionReason?: string;
}

// ============================================================================
// 2. CORE ENGINE IMPLEMENTATION
// ============================================================================

export class CustomsTransitGuaranteeMonitorEngine {
  private accounts: Map<string, GuaranteeAccount> = new Map();
  private reservations: Map<string, TransitReservationRecord> = new Map();

  constructor(initialAccounts?: GuaranteeAccount[]) {
    if (initialAccounts) {
      for (const acc of initialAccounts) {
        this.accounts.set(acc.grn, { ...acc });
      }
    }
  }

  /**
   * Registers or updates a comprehensive guarantee account.
   */
  public registerAccount(account: GuaranteeAccount): void {
    this.accounts.set(account.grn, { ...account });
  }

  /**
   * Retrieves an account by GRN.
   */
  public getAccount(grn: string): GuaranteeAccount | undefined {
    return this.accounts.get(grn);
  }

  /**
   * Lists all registered accounts.
   */
  public listAccounts(): GuaranteeAccount[] {
    return Array.from(this.accounts.values());
  }

  /**
   * Calculates potential customs debt for a consignment based on UCC Art. 90 rules.
   * If duty/VAT are not explicitly provided, applies statutory default rate (30% of CIF value).
   */
  public calculatePotentialDebt(
    items: TransitConsignmentItem[],
  ): PotentialDebtBreakdown {
    let cifTotalEur = 0;
    let customsDutyEur = 0;
    let importVatEur = 0;
    let exciseDutyEur = 0;
    let statutoryDefaultApplied = false;

    for (const item of items) {
      cifTotalEur += item.cifValueEur;

      if (
        item.customsDutyRatePercent === undefined &&
        item.importVatRatePercent === undefined &&
        !item.exciseDutyEur
      ) {
        // UCC Statutory Default fallback for unclassified / estimate transit items
        statutoryDefaultApplied = true;
        const estimatedDebt = Math.round(item.cifValueEur * 0.3 * 100) / 100;
        customsDutyEur += Math.round(item.cifValueEur * 0.08 * 100) / 100;
        importVatEur +=
          estimatedDebt - Math.round(item.cifValueEur * 0.08 * 100) / 100;
      } else {
        const dutyRate = item.customsDutyRatePercent ?? 0;
        const duty =
          Math.round(item.cifValueEur * (dutyRate / 100) * 100) / 100;
        customsDutyEur += duty;

        const vatRate = item.importVatRatePercent ?? 21.0;
        const taxableVatBase = item.cifValueEur + duty;
        const vat = Math.round(taxableVatBase * (vatRate / 100) * 100) / 100;
        importVatEur += vat;

        if (item.exciseDutyEur) {
          exciseDutyEur += Math.round(item.exciseDutyEur * 100) / 100;
        }
      }
    }

    const totalPotentialDebtEur =
      Math.round((customsDutyEur + importVatEur + exciseDutyEur) * 100) / 100;

    return {
      cifTotalEur: Math.round(cifTotalEur * 100) / 100,
      customsDutyEur: Math.round(customsDutyEur * 100) / 100,
      importVatEur: Math.round(importVatEur * 100) / 100,
      exciseDutyEur: Math.round(exciseDutyEur * 100) / 100,
      totalPotentialDebtEur,
      statutoryDefaultApplied,
    };
  }

  /**
   * Evaluates the current ledger, utilization rate, and quota status of a GRN.
   */
  public evaluateLedger(grn: string): GuaranteeLedgerEvaluation {
    const acc = this.accounts.get(grn);
    if (!acc) {
      throw new Error(`Guarantee Reference Number ${grn} not found.`);
    }

    let activeReserved = 0;
    let activeCount = 0;

    for (const res of this.reservations.values()) {
      if (res.grn === grn && res.status === "ACTIVE_IN_TRANSIT") {
        activeReserved += res.potentialDebtEur;
        activeCount++;
      }
    }

    activeReserved = Math.round(activeReserved * 100) / 100;
    const availableBalanceEur =
      Math.round((acc.referenceAmount - activeReserved) * 100) / 100;
    const utilizationRatePercent =
      Math.round((activeReserved / acc.referenceAmount) * 1000) / 10;

    let quotaStatus: QuotaStatus = "NORMAL";
    const alertDirectives: string[] = [];

    if (utilizationRatePercent >= 100) {
      quotaStatus = "EXHAUSTED_LOCKOUT";
      alertDirectives.push(
        `CRITICAL: Guarantee ${grn} is 100% EXHAUSTED (${utilizationRatePercent}%). All new transit declarations will trigger NCTS IE055 rejection.`,
      );
    } else if (utilizationRatePercent >= 80) {
      quotaStatus = "WARNING_THRESHOLD";
      alertDirectives.push(
        `WARNING: Guarantee ${grn} utilization has exceeded 80% (${utilizationRatePercent}%). Immediate reference amount top-up or transit discharge expediting advised.`,
      );
    }

    return {
      grn,
      referenceAmountEur: acc.referenceAmount,
      totalReservedInTransitEur: activeReserved,
      availableBalanceEur,
      utilizationRatePercent,
      quotaStatus,
      activeTransitMovementsCount: activeCount,
      alertDirectives,
    };
  }

  /**
   * Attempts to reserve guarantee quota for an MRN movement.
   * Rejects if available balance is insufficient.
   */
  public reserveQuota(
    grn: string,
    mrn: string,
    potentialDebtEur: number,
  ): ReservationResult {
    const acc = this.accounts.get(grn);
    if (!acc) {
      throw new Error(`Guarantee ${grn} not found.`);
    }

    if (!acc.isActive) {
      return {
        success: false,
        ledger: this.evaluateLedger(grn),
        rejectionReason: `Guarantee account ${grn} is deactivated or suspended.`,
      };
    }

    const currentLedger = this.evaluateLedger(grn);

    if (potentialDebtEur > currentLedger.availableBalanceEur) {
      return {
        success: false,
        ledger: currentLedger,
        rejectionReason: `Insufficient guarantee balance on ${grn}. Requested €${potentialDebtEur.toLocaleString()}, available €${currentLedger.availableBalanceEur.toLocaleString()}.`,
      };
    }

    const reservationId = `RES-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const record: TransitReservationRecord = {
      reservationId,
      mrn,
      grn,
      potentialDebtEur: Math.round(potentialDebtEur * 100) / 100,
      reservedAt: new Date().toISOString(),
      status: "ACTIVE_IN_TRANSIT",
    };

    this.reservations.set(reservationId, record);

    const updatedLedger = this.evaluateLedger(grn);

    return {
      success: true,
      reservation: record,
      ledger: updatedLedger,
    };
  }

  /**
   * Releases a reserved guarantee quota upon destination arrival discharge (NCTS IE045).
   */
  public releaseQuota(mrn: string): {
    success: boolean;
    releasedDebtEur?: number;
    ledger?: GuaranteeLedgerEvaluation;
    message: string;
  } {
    let targetRecord: TransitReservationRecord | undefined;

    for (const res of this.reservations.values()) {
      if (res.mrn === mrn && res.status === "ACTIVE_IN_TRANSIT") {
        targetRecord = res;
        break;
      }
    }

    if (!targetRecord) {
      return {
        success: false,
        message: `No active transit reservation found for MRN: ${mrn}`,
      };
    }

    targetRecord.status = "DISCHARGED_RELEASED";
    targetRecord.releasedAt = new Date().toISOString();

    const updatedLedger = this.evaluateLedger(targetRecord.grn);

    return {
      success: true,
      releasedDebtEur: targetRecord.potentialDebtEur,
      ledger: updatedLedger,
      message: `Successfully released €${targetRecord.potentialDebtEur.toLocaleString()} for MRN ${mrn}.`,
    };
  }

  /**
   * Lists all reservations for a given GRN.
   */
  public getReservationsByGrn(grn: string): TransitReservationRecord[] {
    return Array.from(this.reservations.values()).filter((r) => r.grn === grn);
  }
}
