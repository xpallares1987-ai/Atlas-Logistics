/**
 * @file fmc-demurrage-dispute.engine.ts
 * @description Sovereign pure calculation engine for Ocean Shipping Reform Act of 2022 (OSRA-22)
 * and FMC Final Rule on Demurrage & Detention Billing Requirements (46 CFR § 541).
 * Audits 13 mandatory statutory invoice elements, verifies 30-day issuance deadlines,
 * calculates terminal clock-stopping days under the Incentive Principle, and synthesizes
 * FMC Part 502 Charge Complaint dossiers.
 * @module @atlas/scm/engines/fmc-demurrage-dispute
 * @see {@link docs/adr/0051-fmc-ocean-demurrage-and-detention-dispute-arbitrator.md}
 */

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type FmcStatutoryElementId =
  | "BILL_OF_LADING_NUMBER"
  | "CONTAINER_NUMBER"
  | "PORT_OF_DISCHARGE"
  | "CONTAINER_AVAILABILITY_DATE"
  | "EARLIEST_RETURN_DATE"
  | "FREE_TIME_START_DATE"
  | "FREE_TIME_END_DATE"
  | "FREE_TIME_DAYS_ALLOWED"
  | "INVOICE_DATE"
  | "INVOICE_DUE_DATE"
  | "DAILY_RATE_BREAKDOWN"
  | "CARRIER_DISPUTE_CONTACT"
  | "FMC_COMPLIANCE_CERTIFICATION";

export type ClockStopReasonCode =
  | "TERMINAL_GATE_CLOSED"
  | "APPOINTMENT_UNAVAILABLE"
  | "GOVERNMENT_HOLD"
  | "CHASSIS_DEFICIT"
  | "EARLIEST_RETURN_DATE_RESTRICTION"
  | "PORT_CONGESTION_FORCE_MAJEURE";

export interface FmcStatutoryElementDefinition {
  id: FmcStatutoryElementId;
  name: string;
  cfrCitation: string;
  description: string;
}

export interface FmcTariffTier {
  fromDay: number;
  toDay?: number;
  dailyRate: number;
  currency: string;
}

export interface FmcInvoiceInput {
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  carrierName: string;
  carrierScac: string;
  billOfLadingNumber?: string;
  containerNumber?: string;
  portOfDischarge?: string; // UN/LOCODE or terminal name
  containerAvailabilityDate?: string; // YYYY-MM-DD
  earliestReturnDate?: string; // YYYY-MM-DD (mandatory for export or detention)
  freeTimeStartDate?: string; // YYYY-MM-DD
  freeTimeEndDate?: string; // YYYY-MM-DD
  freeTimeDaysAllowed?: number;
  invoiceDueDate?: string; // YYYY-MM-DD
  lastIncurredDate?: string; // YYYY-MM-DD (date charge was last incurred)
  tariffTiers?: FmcTariffTier[];
  carrierDisputeContact?: string; // email, telephone or dispute portal URL
  hasFmcComplianceCertification?: boolean; // 46 CFR § 541.6(a)(13)
  chargeType: "DEMURRAGE" | "DETENTION" | "PER_DIEM";
  totalAmountInvoiced: number;
  currency: string;
}

export interface FmcElementAuditDetail {
  elementId: FmcStatutoryElementId;
  name: string;
  cfrCitation: string;
  present: boolean;
  value?: string | number;
  violationMessage?: string;
}

export interface FmcInvoiceAuditResult {
  invoiceNumber: string;
  isFullyCompliant: boolean;
  isStatutoryVoid: boolean;
  statutoryReleaseFromPayment: boolean; // 46 CFR § 541.4
  daysToIssueFromLastIncurred?: number;
  isUntimelyIssued: boolean; // > 30 calendar days per 46 CFR § 541.5
  complianceScorePercent: number;
  missingElements: FmcStatutoryElementId[];
  elementAudits: FmcElementAuditDetail[];
  legalGroundsSummary: string[];
}

export interface TerminalClockStopEvent {
  id: string;
  reasonCode: ClockStopReasonCode;
  description: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  officialNoticeUrl?: string;
  terminalCode?: string;
}

export interface ClockStoppageEvaluationParams {
  invoice: FmcInvoiceInput;
  billedStartDate: string; // YYYY-MM-DD
  billedEndDate: string; // YYYY-MM-DD
  stopEvents: TerminalClockStopEvent[];
  tariffTiers: FmcTariffTier[];
}

export interface DailyClockAuditItem {
  date: string; // YYYY-MM-DD
  incurredCharge: boolean;
  isClockStopped: boolean;
  applicableDailyRate: number;
  clockStopReason?: ClockStopReasonCode;
  clockStopDescription?: string;
}

export interface ClockStoppageEvaluationResult {
  totalBilledDays: number;
  lawfulDemurrageDays: number;
  unlawfulClockStoppedDays: number;
  originalInvoicedAmount: number;
  recalculatedLawfulAmount: number;
  disputedRefundAmount: number;
  currency: string;
  dailyAuditTrail: DailyClockAuditItem[];
  participatingEvents: TerminalClockStopEvent[];
}

export type ClockStoppageResult = ClockStoppageEvaluationResult;

export interface FmcChargeComplaintDossier {
  dossierId: string;
  createdDate: string;
  regulatoryJurisdiction: "US_FMC_OSRA_2022_46_CFR_541";
  complainantName: string;
  carrierName: string;
  carrierScac: string;
  billOfLading: string;
  containerNumber: string;
  invoiceNumber: string;
  statutoryVoidStatus: boolean;
  primaryViolations: string[];
  totalDisputedAmount: number;
  currency: string;
  chronologicalTimeline: { date: string; event: string; legalImpact: string }[];
  formalDemandLetterText: string;
  xmlComplaintEnvelope: string;
}

// ============================================================================
// 2. STATUTORY DEFINITIONS & RULES
// ============================================================================

export const FMC_13_STATUTORY_ELEMENTS: FmcStatutoryElementDefinition[] = [
  {
    id: "BILL_OF_LADING_NUMBER",
    name: "Bill of Lading (B/L) Number",
    cfrCitation: "46 CFR § 541.6(a)(1)",
    description: "The bill of lading number associated with the shipment.",
  },
  {
    id: "CONTAINER_NUMBER",
    name: "Container Number",
    cfrCitation: "46 CFR § 541.6(a)(2)",
    description: "The specific ISO container identification number.",
  },
  {
    id: "PORT_OF_DISCHARGE",
    name: "Port of Discharge / Destination Point",
    cfrCitation: "46 CFR § 541.6(a)(3)",
    description:
      "The designated port of discharge or intermodal delivery point.",
  },
  {
    id: "CONTAINER_AVAILABILITY_DATE",
    name: "Container Availability Date",
    cfrCitation: "46 CFR § 541.6(a)(4)",
    description:
      "The specific calendar date when container was physically available for merchant pickup.",
  },
  {
    id: "EARLIEST_RETURN_DATE",
    name: "Earliest Return Date (ERD)",
    cfrCitation: "46 CFR § 541.6(a)(5)",
    description:
      "Earliest date equipment could be returned to the marine terminal or depot.",
  },
  {
    id: "FREE_TIME_START_DATE",
    name: "Free Time Start Date",
    cfrCitation: "46 CFR § 541.6(a)(6)",
    description: "The initial date when allowed free time commenced.",
  },
  {
    id: "FREE_TIME_END_DATE",
    name: "Free Time End Date",
    cfrCitation: "46 CFR § 541.6(a)(7)",
    description:
      "The final calendar date of allowed free time before penalties accrue.",
  },
  {
    id: "FREE_TIME_DAYS_ALLOWED",
    name: "Number of Free Time Days Allowed",
    cfrCitation: "46 CFR § 541.6(a)(8)",
    description:
      "The contractual or tariff-mandated free time quantity in calendar days.",
  },
  {
    id: "INVOICE_DATE",
    name: "Invoice Issuance Date",
    cfrCitation: "46 CFR § 541.6(a)(9)",
    description:
      "The date on which the invoice was dispatched by the billing party.",
  },
  {
    id: "INVOICE_DUE_DATE",
    name: "Invoice Payment Due Date",
    cfrCitation: "46 CFR § 541.6(a)(10)",
    description:
      "The date payment is due, providing minimum 30 days under FMC guidelines.",
  },
  {
    id: "DAILY_RATE_BREAKDOWN",
    name: "Daily Rate Tier Calculation Breakdown",
    cfrCitation: "46 CFR § 541.6(a)(11)",
    description:
      "Itemized breakdown showing specific tariff tier daily rates applied.",
  },
  {
    id: "CARRIER_DISPUTE_CONTACT",
    name: "Carrier Billing Dispute Contact Information",
    cfrCitation: "46 CFR § 541.6(a)(12)",
    description:
      "Direct email address, phone, or web portal for submitting fee disputes.",
  },
  {
    id: "FMC_COMPLIANCE_CERTIFICATION",
    name: "FMC Part 541 Legal Certification Statement",
    cfrCitation: "46 CFR § 541.6(a)(13)",
    description:
      "Statement certifying that charges comply with 46 CFR Part 541 and OSRA-22.",
  },
];

// ============================================================================
// 3. ENGINE IMPLEMENTATION
// ============================================================================

export class FmcDemurrageDisputeEngine {
  /**
   * Evaluates an ocean demurrage or detention invoice against the 13 statutory
   * data elements of 46 CFR § 541.6 and the 30-day issuance deadline under § 541.5.
   */
  public static auditInvoiceCompliance(
    invoice: FmcInvoiceInput,
  ): FmcInvoiceAuditResult {
    const elementAudits: FmcElementAuditDetail[] = [];
    const missingElements: FmcStatutoryElementId[] = [];
    const legalGroundsSummary: string[] = [];

    // 1. Bill of Lading Number
    const hasBl = Boolean(
      invoice.billOfLadingNumber &&
      invoice.billOfLadingNumber.trim().length > 3,
    );
    elementAudits.push({
      elementId: "BILL_OF_LADING_NUMBER",
      name: "Bill of Lading (B/L) Number",
      cfrCitation: "46 CFR § 541.6(a)(1)",
      present: hasBl,
      value: invoice.billOfLadingNumber,
      violationMessage: hasBl
        ? undefined
        : "Invoice lacks mandatory Bill of Lading number.",
    });
    if (!hasBl) missingElements.push("BILL_OF_LADING_NUMBER");

    // 2. Container Number
    const hasCnt = Boolean(
      invoice.containerNumber &&
      /^[A-Z]{4}\d{6,7}$/i.test(invoice.containerNumber.trim()),
    );
    elementAudits.push({
      elementId: "CONTAINER_NUMBER",
      name: "Container Number",
      cfrCitation: "46 CFR § 541.6(a)(2)",
      present: hasCnt,
      value: invoice.containerNumber,
      violationMessage: hasCnt
        ? undefined
        : "Invoice lacks valid ISO 6346 container identifier.",
    });
    if (!hasCnt) missingElements.push("CONTAINER_NUMBER");

    // 3. Port of Discharge
    const hasPod = Boolean(
      invoice.portOfDischarge && invoice.portOfDischarge.trim().length >= 3,
    );
    elementAudits.push({
      elementId: "PORT_OF_DISCHARGE",
      name: "Port of Discharge / Destination Point",
      cfrCitation: "46 CFR § 541.6(a)(3)",
      present: hasPod,
      value: invoice.portOfDischarge,
      violationMessage: hasPod
        ? undefined
        : "Invoice does not specify Port of Discharge or inland terminal.",
    });
    if (!hasPod) missingElements.push("PORT_OF_DISCHARGE");

    // 4. Container Availability Date
    const hasAvail = Boolean(
      invoice.containerAvailabilityDate &&
      this.isValidDate(invoice.containerAvailabilityDate),
    );
    elementAudits.push({
      elementId: "CONTAINER_AVAILABILITY_DATE",
      name: "Container Availability Date",
      cfrCitation: "46 CFR § 541.6(a)(4)",
      present: hasAvail,
      value: invoice.containerAvailabilityDate,
      violationMessage: hasAvail
        ? undefined
        : "Missing specific container availability date (mandatory before free time can run).",
    });
    if (!hasAvail) missingElements.push("CONTAINER_AVAILABILITY_DATE");

    // 5. Earliest Return Date
    // Note: For import demurrage, ERD is strictly required if empty return is restricted, or for detention/export.
    const hasErd = Boolean(
      invoice.earliestReturnDate &&
      this.isValidDate(invoice.earliestReturnDate),
    );
    elementAudits.push({
      elementId: "EARLIEST_RETURN_DATE",
      name: "Earliest Return Date (ERD)",
      cfrCitation: "46 CFR § 541.6(a)(5)",
      present: hasErd,
      value: invoice.earliestReturnDate,
      violationMessage: hasErd
        ? undefined
        : "Earliest return date not provided on invoice.",
    });
    if (!hasErd) missingElements.push("EARLIEST_RETURN_DATE");

    // 6. Free Time Start Date
    const hasFtStart = Boolean(
      invoice.freeTimeStartDate && this.isValidDate(invoice.freeTimeStartDate),
    );
    elementAudits.push({
      elementId: "FREE_TIME_START_DATE",
      name: "Free Time Start Date",
      cfrCitation: "46 CFR § 541.6(a)(6)",
      present: hasFtStart,
      value: invoice.freeTimeStartDate,
      violationMessage: hasFtStart
        ? undefined
        : "Free time start date not indicated on billing schedule.",
    });
    if (!hasFtStart) missingElements.push("FREE_TIME_START_DATE");

    // 7. Free Time End Date
    const hasFtEnd = Boolean(
      invoice.freeTimeEndDate && this.isValidDate(invoice.freeTimeEndDate),
    );
    elementAudits.push({
      elementId: "FREE_TIME_END_DATE",
      name: "Free Time End Date",
      cfrCitation: "46 CFR § 541.6(a)(7)",
      present: hasFtEnd,
      value: invoice.freeTimeEndDate,
      violationMessage: hasFtEnd
        ? undefined
        : "Free time expiration date omitted from invoice.",
    });
    if (!hasFtEnd) missingElements.push("FREE_TIME_END_DATE");

    // 8. Number of Free Time Days Allowed
    const hasFtDays =
      typeof invoice.freeTimeDaysAllowed === "number" &&
      invoice.freeTimeDaysAllowed >= 0;
    elementAudits.push({
      elementId: "FREE_TIME_DAYS_ALLOWED",
      name: "Number of Free Time Days Allowed",
      cfrCitation: "46 CFR § 541.6(a)(8)",
      present: hasFtDays,
      value: invoice.freeTimeDaysAllowed,
      violationMessage: hasFtDays
        ? undefined
        : "Number of free days allowed not quantified.",
    });
    if (!hasFtDays) missingElements.push("FREE_TIME_DAYS_ALLOWED");

    // 9. Invoice Date
    const hasInvDate = Boolean(
      invoice.invoiceDate && this.isValidDate(invoice.invoiceDate),
    );
    elementAudits.push({
      elementId: "INVOICE_DATE",
      name: "Invoice Issuance Date",
      cfrCitation: "46 CFR § 541.6(a)(9)",
      present: hasInvDate,
      value: invoice.invoiceDate,
      violationMessage: hasInvDate
        ? undefined
        : "Invoice date missing or invalid.",
    });
    if (!hasInvDate) missingElements.push("INVOICE_DATE");

    // 10. Invoice Payment Due Date
    const hasDueDate = Boolean(
      invoice.invoiceDueDate && this.isValidDate(invoice.invoiceDueDate),
    );
    elementAudits.push({
      elementId: "INVOICE_DUE_DATE",
      name: "Invoice Payment Due Date",
      cfrCitation: "46 CFR § 541.6(a)(10)",
      present: hasDueDate,
      value: invoice.invoiceDueDate,
      violationMessage: hasDueDate ? undefined : "Invoice due date omitted.",
    });
    if (!hasDueDate) missingElements.push("INVOICE_DUE_DATE");

    // 11. Daily Rate Breakdown
    const hasTiers =
      Array.isArray(invoice.tariffTiers) && invoice.tariffTiers.length > 0;
    elementAudits.push({
      elementId: "DAILY_RATE_BREAKDOWN",
      name: "Daily Rate Tier Calculation Breakdown",
      cfrCitation: "46 CFR § 541.6(a)(11)",
      present: hasTiers,
      value: hasTiers
        ? `${invoice.tariffTiers!.length} tariff tier(s)`
        : undefined,
      violationMessage: hasTiers
        ? undefined
        : "Itemized daily rate tiers and calculation math missing.",
    });
    if (!hasTiers) missingElements.push("DAILY_RATE_BREAKDOWN");

    // 12. Carrier Dispute Contact
    const hasContact = Boolean(
      invoice.carrierDisputeContact &&
      invoice.carrierDisputeContact.trim().length > 5,
    );
    elementAudits.push({
      elementId: "CARRIER_DISPUTE_CONTACT",
      name: "Carrier Billing Dispute Contact Information",
      cfrCitation: "46 CFR § 541.6(a)(12)",
      present: hasContact,
      value: invoice.carrierDisputeContact,
      violationMessage: hasContact
        ? undefined
        : "Designated contact information for fee disputes not provided.",
    });
    if (!hasContact) missingElements.push("CARRIER_DISPUTE_CONTACT");

    // 13. FMC Legal Certification Statement
    const hasCert = invoice.hasFmcComplianceCertification === true;
    elementAudits.push({
      elementId: "FMC_COMPLIANCE_CERTIFICATION",
      name: "FMC Part 541 Legal Certification Statement",
      cfrCitation: "46 CFR § 541.6(a)(13)",
      present: hasCert,
      value: hasCert ? "Certified Compliant" : "Missing / False",
      violationMessage: hasCert
        ? undefined
        : "Mandatory statement certifying compliance with 46 CFR Part 541 omitted.",
    });
    if (!hasCert) missingElements.push("FMC_COMPLIANCE_CERTIFICATION");

    // Verify 30-Day Timeliness Rule (46 CFR § 541.5)
    let daysToIssue: number | undefined;
    let isUntimely = false;
    if (invoice.lastIncurredDate && invoice.invoiceDate) {
      daysToIssue = this.calculateCalendarDayDiff(
        invoice.lastIncurredDate,
        invoice.invoiceDate,
      );
      if (daysToIssue > 30) {
        isUntimely = true;
        legalGroundsSummary.push(
          `UNTIMELY INVOICE (46 CFR § 541.5): Issued ${daysToIssue} calendar days after last incurred charge (statutory limit is 30 calendar days). Billed party is completely discharged from payment obligations.`,
        );
      }
    }

    const compliantCount =
      FMC_13_STATUTORY_ELEMENTS.length - missingElements.length;
    const complianceScorePercent = Math.round(
      (compliantCount / FMC_13_STATUTORY_ELEMENTS.length) * 100,
    );

    const isStatutoryVoid = missingElements.length > 0 || isUntimely;
    const statutoryReleaseFromPayment = isStatutoryVoid;

    if (missingElements.length > 0) {
      legalGroundsSummary.push(
        `STATUTORY INVOICE VOID (46 CFR § 541.4): Invoice omits ${missingElements.length} required statutory element(s) under 46 CFR § 541.6. By operation of federal regulation, any obligation to pay this invoice is eliminated.`,
      );
    }

    return {
      invoiceNumber: invoice.invoiceNumber,
      isFullyCompliant: !isStatutoryVoid,
      isStatutoryVoid,
      statutoryReleaseFromPayment,
      daysToIssueFromLastIncurred: daysToIssue,
      isUntimelyIssued: isUntimely,
      complianceScorePercent,
      missingElements,
      elementAudits,
      legalGroundsSummary,
    };
  }

  /**
   * Evaluates terminal clock-stopping events against a demurrage billing timeframe,
   * calculating lawful vs. unlawful charges under the FMC Incentive Principle.
   */
  public static evaluateClockStoppage(
    params: ClockStoppageEvaluationParams,
  ): ClockStoppageResult {
    const days = this.enumerateDates(
      params.billedStartDate,
      params.billedEndDate,
    );
    const dailyAuditTrail: DailyClockAuditItem[] = [];
    const participatingEvents: TerminalClockStopEvent[] = [];
    const eventSet = new Set<string>();

    let lawfulDays = 0;
    let unlawfulDays = 0;

    for (let i = 0; i < days.length; i++) {
      const dateStr = days[i];
      // Check if date overlaps with any clock-stopping event
      const matchingEvent = params.stopEvents.find(
        (e) => dateStr >= e.startDate && dateStr <= e.endDate,
      );

      // Determine applicable tier daily rate based on cumulative active days
      const currentDayNumber = i + 1;
      const tier = this.resolveTariffTier(params.tariffTiers, currentDayNumber);
      const dailyRate = tier ? tier.dailyRate : 150.0; // fallback standard rate

      if (matchingEvent) {
        unlawfulDays++;
        if (!eventSet.has(matchingEvent.id)) {
          eventSet.add(matchingEvent.id);
          participatingEvents.push(matchingEvent);
        }
        dailyAuditTrail.push({
          date: dateStr,
          incurredCharge: true,
          isClockStopped: true,
          applicableDailyRate: dailyRate,
          clockStopReason: matchingEvent.reasonCode,
          clockStopDescription: matchingEvent.description,
        });
      } else {
        lawfulDays++;
        dailyAuditTrail.push({
          date: dateStr,
          incurredCharge: true,
          isClockStopped: false,
          applicableDailyRate: dailyRate,
        });
      }
    }

    // Recalculate lawful amount by charging only for lawful days using tiered tariff
    let recalculatedLawfulAmount = 0;
    for (let dayIdx = 0; dayIdx < lawfulDays; dayIdx++) {
      const tier = this.resolveTariffTier(params.tariffTiers, dayIdx + 1);
      recalculatedLawfulAmount += tier ? tier.dailyRate : 150.0;
    }

    const disputedRefundAmount = Math.max(
      0,
      Number(
        (params.invoice.totalAmountInvoiced - recalculatedLawfulAmount).toFixed(
          2,
        ),
      ),
    );

    return {
      totalBilledDays: days.length,
      lawfulDemurrageDays: lawfulDays,
      unlawfulClockStoppedDays: unlawfulDays,
      originalInvoicedAmount: params.invoice.totalAmountInvoiced,
      recalculatedLawfulAmount: Number(recalculatedLawfulAmount.toFixed(2)),
      disputedRefundAmount,
      currency: params.invoice.currency,
      dailyAuditTrail,
      participatingEvents,
    };
  }

  /**
   * Generates a formal FMC Part 502 Charge Complaint dossier, complete with
   * statutory citations, timeline, itemized demand, and electronic XML envelope.
   */
  public static generateFmcChargeComplaint(params: {
    complainantName: string;
    invoice: FmcInvoiceInput;
    auditResult: FmcInvoiceAuditResult;
    clockResult?: ClockStoppageResult;
    additionalRemarks?: string;
  }): FmcChargeComplaintDossier {
    const dossierId = `FMC-${params.invoice.carrierScac.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const today = new Date().toISOString().split("T")[0];

    const violations: string[] = [];
    if (params.auditResult.missingElements.length > 0) {
      violations.push(
        `Violation of 46 CFR § 541.6: Invoice omits mandatory statutory elements (${params.auditResult.missingElements.join(", ")}).`,
      );
      violations.push(
        "Application of 46 CFR § 541.4: Billed party is completely relieved of payment obligation.",
      );
    }
    if (params.auditResult.isUntimelyIssued) {
      violations.push(
        `Violation of 46 CFR § 541.5: Untimely billing issued ${params.auditResult.daysToIssueFromLastIncurred} days after charge was last incurred (> 30 days statutory bar).`,
      );
    }
    if (params.clockResult && params.clockResult.unlawfulClockStoppedDays > 0) {
      violations.push(
        `Violation of 46 U.S.C. § 41102(c) and FMC Incentive Principle: ${params.clockResult.unlawfulClockStoppedDays} days billed during verified terminal clock-stoppages.`,
      );
    }

    const totalDisputedAmount = params.auditResult.isStatutoryVoid
      ? params.invoice.totalAmountInvoiced
      : (params.clockResult?.disputedRefundAmount ??
        params.invoice.totalAmountInvoiced);

    const timeline: { date: string; event: string; legalImpact: string }[] = [];
    if (params.invoice.containerAvailabilityDate) {
      timeline.push({
        date: params.invoice.containerAvailabilityDate,
        event: "Container physically available at terminal",
        legalImpact:
          "Anchor date for legitimate free time commencement under 46 CFR § 541.6(a)(4)",
      });
    }
    if (params.invoice.freeTimeEndDate) {
      timeline.push({
        date: params.invoice.freeTimeEndDate,
        event: "Free time expiration date",
        legalImpact:
          "Commencement of lawful demurrage assessment if terminal accessible",
      });
    }
    if (params.clockResult) {
      for (const ev of params.clockResult.participatingEvents) {
        timeline.push({
          date: `${ev.startDate} to ${ev.endDate}`,
          event: `Clock-Stopping Event: ${ev.reasonCode} - ${ev.description}`,
          legalImpact:
            "Demurrage clock frozen under FMC Incentive Principle; billing unlawful",
        });
      }
    }
    timeline.push({
      date: params.invoice.invoiceDate,
      event: `Carrier issued Invoice ${params.invoice.invoiceNumber}`,
      legalImpact: params.auditResult.isUntimelyIssued
        ? "Untimely issuance under 46 CFR § 541.5 (Permanently void)"
        : "Evaluation against 13 statutory elements under 46 CFR § 541.6",
    });

    // Synthesize formal legal demand letter
    const formalDemandLetterText = `
FEDERAL MARITIME COMMISSION DISPUTE NOTICE & FORMAL CHARGE COMPLAINT
Date: ${today}
To: ${params.invoice.carrierName} (${params.invoice.carrierScac})
Attention: Demurrage & Detention Dispute Resolution Department / Certifying Officer
Dispute Reference: ${dossierId}

RE: FORMAL DISPUTE & CANCELLATION DEMAND REGARDING INVOICE ${params.invoice.invoiceNumber}
Container: ${params.invoice.containerNumber || "N/A"} | B/L: ${params.invoice.billOfLadingNumber || "N/A"}
Total Disputed Amount: ${params.invoice.currency} ${totalDisputedAmount.toFixed(2)}

Dear Carrier Representatives:

Please take notice that Complainant ${params.complainantName} hereby formally disputes and rejects Invoice ${params.invoice.invoiceNumber} pursuant to the Ocean Shipping Reform Act of 2022 (OSRA-22, 46 U.S.C. §§ 41102, 41104) and the Federal Maritime Commission (FMC) Final Rule on Demurrage and Detention Billing Requirements (46 CFR Part 541).

LEGAL GROUNDS FOR DISCHARGE OF PAYMENT OBLIGATION:
${violations.map((v, i) => `${i + 1}. ${v}`).join("\n")}

Under 46 CFR § 541.4, "Failure to include any required information on a demurrage or detention invoice eliminates any obligation of the billed party to pay the applicable charge." Consequently, by operation of federal law, no payment obligation exists for this invoice.

DEMAND FOR RELIEF:
We hereby demand:
1. Immediate cancellation and voiding of Invoice ${params.invoice.invoiceNumber} in the amount of ${params.invoice.currency} ${totalDisputedAmount.toFixed(2)}.
2. Written confirmation of cancellation within thirty (30) calendar days pursuant to 46 CFR § 541.5(d).
3. If this amount has already been collected or paid under protest, immediate refund in full.

Failure to resolve this dispute within the 30-day statutory window will result in the immediate filing of a Formal Charge Complaint before the Federal Maritime Commission pursuant to 46 CFR Part 502 and 46 U.S.C. § 41301.

Sincerely,
${params.complainantName}
Authorized Trade Compliance & Legal Officer
Atlas Logistics Sovereign Platform
`.trim();

    // Generate compliant FMC XML envelope
    const xmlComplaintEnvelope = `<?xml version="1.0" encoding="UTF-8"?>
<FmcChargeComplaint xmlns="urn:fmc:gov:osra22:dispute:v1" dossierId="${dossierId}">
  <FilingMetadata>
    <Jurisdiction>46_CFR_PART_541</Jurisdiction>
    <FilingDate>${today}</FilingDate>
    <Complainant>${this.escapeXml(params.complainantName)}</Complainant>
    <RespondentCarrier name="${this.escapeXml(params.invoice.carrierName)}" scac="${params.invoice.carrierScac}" />
  </FilingMetadata>
  <InvoiceReference number="${this.escapeXml(params.invoice.invoiceNumber)}" date="${params.invoice.invoiceDate}">
    <BillOfLading>${this.escapeXml(params.invoice.billOfLadingNumber || "")}</BillOfLading>
    <ContainerNumber>${this.escapeXml(params.invoice.containerNumber || "")}</ContainerNumber>
    <StatutoryVoidStatus>${params.auditResult.isStatutoryVoid ? "true" : "false"}</StatutoryVoidStatus>
    <ComplianceScore>${params.auditResult.complianceScorePercent}%</ComplianceScore>
    <DisputedAmount currency="${params.invoice.currency}">${totalDisputedAmount.toFixed(2)}</DisputedAmount>
  </InvoiceReference>
  <StatutoryViolations>
${violations.map((v) => `    <Violation>${this.escapeXml(v)}</Violation>`).join("\n")}
  </StatutoryViolations>
  <TimelineEvents>
${timeline.map((t) => `    <Event date="${t.date}" name="${this.escapeXml(t.event)}">${this.escapeXml(t.legalImpact)}</Event>`).join("\n")}
  </TimelineEvents>
</FmcChargeComplaint>`.trim();

    return {
      dossierId,
      createdDate: today,
      regulatoryJurisdiction: "US_FMC_OSRA_2022_46_CFR_541",
      complainantName: params.complainantName,
      carrierName: params.invoice.carrierName,
      carrierScac: params.invoice.carrierScac,
      billOfLading: params.invoice.billOfLadingNumber || "N/A",
      containerNumber: params.invoice.containerNumber || "N/A",
      invoiceNumber: params.invoice.invoiceNumber,
      statutoryVoidStatus: params.auditResult.isStatutoryVoid,
      primaryViolations: violations,
      totalDisputedAmount: Number(totalDisputedAmount.toFixed(2)),
      currency: params.invoice.currency,
      chronologicalTimeline: timeline,
      formalDemandLetterText,
      xmlComplaintEnvelope,
    };
  }

  // ============================================================================
  // 4. PRIVATE UTILITIES
  // ============================================================================

  private static isValidDate(str: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const d = new Date(str);
    return !isNaN(d.getTime());
  }

  private static calculateCalendarDayDiff(
    startIso: string,
    endIso: string,
  ): number {
    const s = new Date(startIso).getTime();
    const e = new Date(endIso).getTime();
    const diffMs = e - s;
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  private static enumerateDates(startIso: string, endIso: string): string[] {
    const dates: string[] = [];
    const curr = new Date(startIso);
    const end = new Date(endIso);

    while (curr <= end) {
      dates.push(curr.toISOString().split("T")[0]);
      curr.setDate(curr.getDate() + 1);
    }
    return dates;
  }

  private static resolveTariffTier(
    tiers: FmcTariffTier[],
    dayNumber: number,
  ): FmcTariffTier | undefined {
    return tiers.find((t) => {
      const minMatch = dayNumber >= t.fromDay;
      const maxMatch = t.toDay === undefined || dayNumber <= t.toDay;
      return minMatch && maxMatch;
    });
  }

  private static escapeXml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }
}
