/**
 * @file registry-handlers.ts
 * @description Handlers for EU ETS settlements, Green BAF, Article 21 pooling, banking/borrowing, and Union Registry.
 * @module @atlas/api/modules/fueleu/registry-handlers
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { FastifyRequest, FastifyReply } from "fastify";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { eq, desc } from "drizzle-orm";
import {
  FuelEuCalculatorService,
  FuelConsumptionItem,
} from "./fueleu-calculator.service.js";
import { EtsMaritimeService, MaritimeScope } from "./ets-maritime.service.js";
import { ThetisMrvXmlService } from "./thetis-mrv-xml.service.js";
import { PDFService } from "../../services/pdf.service.js";
import { CarbonInsettingLedgerService } from "../carbon-insetting/carbon-insetting-ledger.service.js";
import { EtsGreenBafSettlementService } from "./ets-green-baf-settlement.service.js";
import { FuelEuPoolService } from "./fueleu-pool.service.js";
import { FuelEuFlexibilityService } from "./fueleu-flexibility.service.js";
import { UnionRegistrySurrenderService } from "./union-registry-surrender.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

export async function handleListPenalties(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  const penalties = await CarbonInsettingLedgerService.getFuelEuPenalties();
  return reply.send({ success: true, count: penalties.length, penalties });
}

export async function handleSettleEts(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    shipmentId?: string;
    voyageId: string;
    teuCount?: number;
    containerCount40Ft?: number;
    customEuaPrice?: number;
    invoiceId?: string;
  };

  if (!body?.voyageId) {
    return reply
      .status(400)
      .send({ error: "Missing required parameter 'voyageId'" });
  }

  try {
    const settlement =
      await EtsGreenBafSettlementService.settleGreenBafForShipment({
        shipmentId: body.shipmentId || "sh_demo_01",
        voyageId: body.voyageId,
        teuCount: Number(body.teuCount || 1),
        containerCount40Ft: body.containerCount40Ft,
        customEuaPrice: body.customEuaPrice,
        invoiceId: body.invoiceId,
      });

    return reply.send({ success: true, settlement });
  } catch (err: unknown) {
    return reply
      .status(400)
      .send({ error: getErrorMessage(err, "Failed to settle Green BAF") });
  }
}

export async function handleListGreenBafSurcharges(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const query = request.query as { shipmentId?: string };
    const surcharges = await EtsGreenBafSettlementService.getGreenBafSurcharges(
      query.shipmentId,
    );
    return reply.send({ success: true, surcharges });
  } catch (err: unknown) {
    return reply.status(500).send({
      error: getErrorMessage(err, "Failed to retrieve Green BAF surcharges"),
    });
  }
}

export async function handleAttachGreenBafInvoice(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    surchargeId: string;
    invoiceId: string;
  };

  if (!body?.surchargeId || !body?.invoiceId) {
    return reply.status(400).send({
      error: "Missing required parameters 'surchargeId' and 'invoiceId'",
    });
  }

  try {
    const result = await EtsGreenBafSettlementService.attachGreenBafToInvoice({
      surchargeId: body.surchargeId,
      invoiceId: body.invoiceId,
    });

    return reply.send(result);
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to attach Green BAF to invoice"),
    });
  }
}

export async function handleCreatePool(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    poolCode: string;
    poolName: string;
    reportingYear: number;
    managingOperatorName: string;
    vesselIds: string[];
    remarks?: string;
  };

  if (
    !body?.poolCode ||
    !body?.poolName ||
    !body?.reportingYear ||
    !Array.isArray(body?.vesselIds) ||
    body.vesselIds.length === 0
  ) {
    return reply.status(400).send({
      error:
        "Missing required fields: poolCode, poolName, reportingYear, and non-empty vesselIds array",
    });
  }

  try {
    const result = await FuelEuPoolService.createPool({
      poolCode: body.poolCode,
      poolName: body.poolName,
      reportingYear: Number(body.reportingYear),
      managingOperatorName:
        body.managingOperatorName || "Atlas Decarbonization Pool Operator",
      vesselIds: body.vesselIds,
      remarks: body.remarks,
    });

    return reply.send({ success: true, ...result });
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to register compliance pool"),
    });
  }
}

export async function handleSettlePool(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };

  try {
    const settlement = await FuelEuPoolService.settlePoolCompensation(id);
    return reply.send({ success: true, settlement });
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to settle pool penalties"),
    });
  }
}

export async function handleBankSurplus(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const body = request.body as { amountGco2eq?: number } | undefined;

  try {
    const result = await FuelEuFlexibilityService.bankSurplus(
      id,
      body?.amountGco2eq,
    );
    return reply.send({ success: true, ...result });
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to bank surplus compliance balance"),
    });
  }
}

export async function handleBorrowCompliance(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const body = request.body as { amountGco2eq?: number } | undefined;

  try {
    const result = await FuelEuFlexibilityService.borrowDeficit(
      id,
      body?.amountGco2eq,
    );
    return reply.send({ success: true, ...result });
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to borrow compliance deficit"),
    });
  }
}

export async function handleListRegistryAccounts(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const query = request.query as { companyId?: string };
    const accounts = await UnionRegistrySurrenderService.getAccounts(
      query.companyId,
    );
    return reply.send(accounts);
  } catch (err: unknown) {
    return reply.status(500).send({
      error: getErrorMessage(err, "Failed to retrieve Union Registry accounts"),
    });
  }
}

export async function handleGetRegistryAccountById(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  try {
    const account = await UnionRegistrySurrenderService.getAccountById(id);
    if (!account) {
      return reply
        .status(404)
        .send({ error: `Registry account '${id}' not found` });
    }
    return reply.send(account);
  } catch (err: unknown) {
    return reply.status(500).send({
      error: getErrorMessage(err, "Failed to fetch registry account"),
    });
  }
}

export async function handleDepositRegistryAccount(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  const body = request.body as {
    amountTonnes: number;
    unitPriceEur?: number;
  };

  if (!body?.amountTonnes || body.amountTonnes <= 0) {
    return reply.status(400).send({ error: "Invalid deposit amountTonnes" });
  }

  try {
    const result = await UnionRegistrySurrenderService.depositEua({
      accountId: id,
      amountTonnes: body.amountTonnes,
      unitPriceEur: body.unitPriceEur,
    });
    return reply.send(result);
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(
        err,
        "Failed to deposit EUAs into registry account",
      ),
    });
  }
}

export async function handlePreflightSurrender(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    voyageId: string;
    sourceAccountId?: string;
    customEuaPrice?: number;
  };

  if (!body?.voyageId) {
    return reply
      .status(400)
      .send({ error: "Missing required parameter 'voyageId'" });
  }

  try {
    const preflight =
      await UnionRegistrySurrenderService.preflightVoyageSurrender({
        voyageId: body.voyageId,
        sourceAccountId: body.sourceAccountId,
        customEuaPrice: body.customEuaPrice,
      });
    return reply.send(preflight);
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to preflight voyage surrender"),
    });
  }
}

export async function handleSurrenderRegistry(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const body = request.body as {
    voyageId: string;
    sourceAccountId?: string;
    customEuaPrice?: number;
    destinationAccountIdentifier?: string;
  };

  if (!body?.voyageId) {
    return reply
      .status(400)
      .send({ error: "Missing required parameter 'voyageId'" });
  }

  try {
    const result = await UnionRegistrySurrenderService.executeSurrender({
      voyageId: body.voyageId,
      sourceAccountId: body.sourceAccountId,
      customEuaPrice: body.customEuaPrice,
      destinationAccountIdentifier: body.destinationAccountIdentifier,
    });
    return reply.send(result);
  } catch (err: unknown) {
    return reply.status(400).send({
      error: getErrorMessage(err, "Failed to execute EUA surrender"),
    });
  }
}

export async function handleListRegistryTransactions(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const query = request.query as { accountId?: string };
    const transactions = await UnionRegistrySurrenderService.getTransactions(
      query.accountId,
    );
    return reply.send(transactions);
  } catch (err: unknown) {
    return reply.status(500).send({
      error: getErrorMessage(err, "Failed to retrieve registry transactions"),
    });
  }
}

export async function handleGetRegistryTransactionXml(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const { id } = request.params as { id: string };
  try {
    const tx = await UnionRegistrySurrenderService.getTransactionById(id);
    if (!tx || !tx.xmlPayloadContent) {
      return reply
        .status(404)
        .send({ error: "Transaction XML document not found" });
    }

    return reply
      .header("Content-Type", "application/xml; charset=utf-8")
      .header(
        "Content-Disposition",
        `attachment; filename="${tx.transactionReference}.xml"`,
      )
      .send(tx.xmlPayloadContent);
  } catch (err: unknown) {
    return reply.status(500).send({
      error: getErrorMessage(err, "Failed to stream transaction XML"),
    });
  }
}
