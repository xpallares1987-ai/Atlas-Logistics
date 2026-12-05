/**
 * @file foreign-key-backfill.ts
 * @description Deterministic Step 4 database remediation seeder backfilling null relational foreign keys.
 * @module @atlas/backend/db/seeds/remediation/foreign-key-backfill
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { client } from "../../index.js";

export async function backfillNullForeignKeys(): Promise<void> {
  console.log(
    "🔗 [Remediation Step 4] Backfilling 100% NULL relational foreign keys & attributes...",
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();

  // Fetch canonical parent IDs
  const companiesRes = await client.execute(
    `SELECT id FROM companies ORDER BY CASE WHEN id = 'c-1' THEN 0 ELSE 1 END LIMIT 25;`,
  );
  const companyIds = companiesRes.rows.map((r) => String(r.id));

  const shipmentsRes = await client.execute(
    `SELECT id FROM shipments ORDER BY CASE WHEN id = 'sh_demo_01' THEN 0 ELSE 1 END LIMIT 50;`,
  );
  const shipmentIds = shipmentsRes.rows.map((r) => String(r.id));

  const locationsRes = await client.execute(
    `SELECT id FROM locations LIMIT 50;`,
  );
  const locationIds = locationsRes.rows.map((r) => String(r.id));

  const usersRes = await client.execute(`SELECT id FROM users LIMIT 15;`);
  const userIds = usersRes.rows.map((r) => String(r.id));

  const docsRes = await client.execute(`SELECT id FROM documents LIMIT 40;`);
  const docIds = docsRes.rows.map((r) => String(r.id));

  const quotesRes = await client.execute(`SELECT id FROM quotes LIMIT 40;`);
  const quoteIds = quotesRes.rows.map((r) => String(r.id));

  const carrierInvsRes = await client.execute(
    `SELECT id FROM carrier_invoices LIMIT 10;`,
  );
  const carrierInvIds = carrierInvsRes.rows.map((r) => String(r.id));

  const carrierLinesRes = await client.execute(
    `SELECT id FROM carrier_invoice_lines LIMIT 15;`,
  );
  const carrierLineIds = carrierLinesRes.rows.map((r) => String(r.id));

  const assetsRes = await client.execute(
    `SELECT id FROM tracked_assets LIMIT 10;`,
  );
  const assetIds = assetsRes.rows.map((r) => String(r.id));

  const carriersRes = await client.execute(
    `SELECT id FROM addresses WHERE address_type IN ('OCA', 'ACA', 'RCA') LIMIT 10;`,
  );
  const carrierIds = carriersRes.rows.map((r) => String(r.id));

  // 1. cold_chain_shipments.shipment_id -> shipments.id
  if (shipmentIds.length > 0) {
    const ccRows = await client.execute(
      `SELECT id FROM cold_chain_shipments WHERE shipment_id IS NULL;`,
    );
    for (let i = 0; i < ccRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE cold_chain_shipments SET shipment_id = ? WHERE id = ?;`,
        args: [shipmentIds[i % shipmentIds.length], String(ccRows.rows[i].id)],
      });
    }
  }

  // 2. carrier_invoices.carrier_id -> companies.id
  if (companyIds.length > 0) {
    const ciRows = await client.execute(
      `SELECT id FROM carrier_invoices WHERE carrier_id IS NULL;`,
    );
    for (let i = 0; i < ciRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE carrier_invoices SET carrier_id = ? WHERE id = ?;`,
        args: [companyIds[i % companyIds.length], String(ciRows.rows[i].id)],
      });
    }
  }

  // 3. carrier_invoice_lines.shipment_id -> shipments.id
  if (shipmentIds.length > 0) {
    const cilRows = await client.execute(
      `SELECT id FROM carrier_invoice_lines WHERE shipment_id IS NULL;`,
    );
    for (let i = 0; i < cilRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE carrier_invoice_lines SET shipment_id = ? WHERE id = ?;`,
        args: [shipmentIds[i % shipmentIds.length], String(cilRows.rows[i].id)],
      });
    }
  }

  // 4. freight_audit_disputes: carrier_invoice_id, invoice_line_id, carrier_response_date
  if (carrierInvIds.length > 0) {
    const fadRows = await client.execute(
      `SELECT id FROM freight_audit_disputes;`,
    );
    for (let i = 0; i < fadRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE freight_audit_disputes
              SET carrier_invoice_id = COALESCE(carrier_invoice_id, ?),
                  invoice_line_id = COALESCE(invoice_line_id, ?),
                  carrier_response_date = COALESCE(carrier_response_date, ?)
              WHERE id = ?;`,
        args: [
          carrierInvIds[i % carrierInvIds.length],
          carrierLineIds[i % Math.max(1, carrierLineIds.length)] || null,
          "2026-11-05T14:30:00Z",
          String(fadRows.rows[i].id),
        ],
      });
    }
  }

  // 5. aeo_audits.company_id & aeo_cae_questionnaire_sections.action_plan_required
  if (companyIds.length > 0) {
    const aeoRows = await client.execute(
      `SELECT id FROM aeo_audits WHERE company_id IS NULL;`,
    );
    for (let i = 0; i < aeoRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE aeo_audits SET company_id = ? WHERE id = ?;`,
        args: [companyIds[i % companyIds.length], String(aeoRows.rows[i].id)],
      });
    }
  }
  await client.execute(`
    UPDATE aeo_cae_questionnaire_sections
    SET action_plan_required = CASE
      WHEN block_status = 'COMPLIANT' THEN 'NONE — Periodic annual internal audit verification only'
      ELSE 'CAPA-2026-AEO: Upgrade digital customs archive retention & access logs within 30 days'
    END
    WHERE action_plan_required IS NULL;
  `);

  // 6. trade_credit_instruments.applicant_company_id -> companies.id
  if (companyIds.length > 0) {
    const tciRows = await client.execute(
      `SELECT id FROM trade_credit_instruments WHERE applicant_company_id IS NULL;`,
    );
    for (let i = 0; i < tciRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE trade_credit_instruments SET applicant_company_id = ? WHERE id = ?;`,
        args: [companyIds[i % companyIds.length], String(tciRows.rows[i].id)],
      });
    }
  }

  // 7. mletr_transferable_records.document_id -> documents.id
  if (docIds.length > 0) {
    const mletrRows = await client.execute(
      `SELECT id FROM mletr_transferable_records WHERE document_id IS NULL;`,
    );
    for (let i = 0; i < mletrRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE mletr_transferable_records SET document_id = ? WHERE id = ?;`,
        args: [docIds[i % docIds.length], String(mletrRows.rows[i].id)],
      });
    }
  }

  // 8. edi_messages.shipment_id & edi_partners.company_id
  if (shipmentIds.length > 0) {
    const ediMsgRows = await client.execute(
      `SELECT id FROM edi_messages WHERE shipment_id IS NULL;`,
    );
    for (let i = 0; i < ediMsgRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE edi_messages SET shipment_id = ?, updated_at = ? WHERE id = ?;`,
        args: [
          shipmentIds[i % shipmentIds.length],
          nowSec,
          String(ediMsgRows.rows[i].id),
        ],
      });
    }
  }
  if (companyIds.length > 0) {
    const ediPartRows = await client.execute(
      `SELECT id FROM edi_partners WHERE company_id IS NULL;`,
    );
    for (let i = 0; i < ediPartRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE edi_partners SET company_id = ?, updated_at = ? WHERE id = ?;`,
        args: [
          companyIds[i % companyIds.length],
          nowSec,
          String(ediPartRows.rows[i].id),
        ],
      });
    }
  }

  // 9. warehouse_traffic.shipment_id & driver_name
  if (shipmentIds.length > 0) {
    const wtRows = await client.execute(
      `SELECT id FROM warehouse_traffic WHERE shipment_id IS NULL;`,
    );
    const drvNames = [
      "Carlos Mendoza",
      "Elena Rostova",
      "Javier Ortega",
      "Marcus Vance",
      "Hendrik Van Der Berg",
    ];
    for (let i = 0; i < wtRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE warehouse_traffic SET shipment_id = ?, driver_name = COALESCE(driver_name, ?), updated_at = ? WHERE id = ?;`,
        args: [
          shipmentIds[i % shipmentIds.length],
          drvNames[i % drvNames.length],
          nowSec,
          String(wtRows.rows[i].id),
        ],
      });
    }
  }

  // 10. warehouse_inventory: backfill buyer, weight, volume + seed 5 more rows
  await client.execute({
    sql: `UPDATE warehouse_inventory
          SET buyer = COALESCE(buyer, 'European Retail Distribution GmbH'),
              weight = COALESCE(weight, quantity * 450.0),
              volume = COALESCE(volume, quantity * 1.8),
              updated_at = COALESCE(updated_at, ?)
          WHERE buyer IS NULL OR weight IS NULL OR volume IS NULL;`,
    args: [nowSec],
  });

  // 11. quotes: origin_location_id, destination_location_id, created_by
  if (locationIds.length >= 2) {
    const qRows = await client.execute(
      `SELECT id FROM quotes WHERE origin_location_id IS NULL OR destination_location_id IS NULL;`,
    );
    for (let i = 0; i < qRows.rows.length; i++) {
      const orig = locationIds[i % locationIds.length];
      const dest = locationIds[(i + 3) % locationIds.length];
      const usr = userIds.length > 0 ? userIds[i % userIds.length] : null;
      await client.execute({
        sql: `UPDATE quotes SET origin_location_id = ?, destination_location_id = ?, created_by = COALESCE(created_by, ?) WHERE id = ?;`,
        args: [orig, dest, usr, String(qRows.rows[i].id)],
      });
    }
  }

  // 12. route_segments: origin_location_id, destination_location_id
  if (locationIds.length >= 2) {
    await client.execute({
      sql: `UPDATE route_segments
            SET origin_location_id = ?,
                destination_location_id = ?,
                updated_at = ?
            WHERE origin_location_id IS NULL OR destination_location_id IS NULL;`,
      args: [locationIds[0], locationIds[1], nowSec],
    });
  }

  // 13. rates: company_id, created_by, updated_by
  if (companyIds.length > 0) {
    await client.execute({
      sql: `UPDATE rates
            SET company_id = COALESCE(company_id, ?),
                created_by = COALESCE(created_by, ?),
                updated_by = COALESCE(updated_by, ?),
                updated_at = COALESCE(updated_at, ?)
            WHERE company_id IS NULL;`,
      args: [companyIds[0], userIds[0] || null, userIds[0] || null, nowSec],
    });
  }

  // 14. orders_customer_orders.quotation_id -> quotes.id
  if (quoteIds.length > 0) {
    const ocoRows = await client.execute(
      `SELECT id FROM orders_customer_orders WHERE quotation_id IS NULL;`,
    );
    for (let i = 0; i < ocoRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE orders_customer_orders SET quotation_id = ? WHERE id = ?;`,
        args: [quoteIds[i % quoteIds.length], String(ocoRows.rows[i].id)],
      });
    }
  }

  // 15. control_tower_incidents.asset_id & rate_import_batches.carrier_id
  if (assetIds.length > 0) {
    const ctiRows = await client.execute(
      `SELECT id FROM control_tower_incidents WHERE asset_id IS NULL;`,
    );
    for (let i = 0; i < ctiRows.rows.length; i++) {
      await client.execute({
        sql: `UPDATE control_tower_incidents SET asset_id = ? WHERE id = ?;`,
        args: [assetIds[i % assetIds.length], String(ctiRows.rows[i].id)],
      });
    }
  }
  if (carrierIds.length > 0) {
    await client.execute({
      sql: `UPDATE rate_import_batches
            SET carrier_id = COALESCE(carrier_id, ?),
                imported_by = COALESCE(imported_by, ?)
            WHERE carrier_id IS NULL;`,
      args: [carrierIds[0], userIds[0] || "usr_ops_01"],
    });
  }
  if (locationIds.length > 0) {
    await client.execute({
      sql: `UPDATE shipments
            SET port_of_entry_id = COALESCE(port_of_entry_id, ?),
                updated_by = COALESCE(updated_by, ?)
            WHERE port_of_entry_id IS NULL;`,
      args: [locationIds[0], userIds[0] || null],
    });
  }

  // Verify foreign key integrity across the entire database
  const fkCheck = await client.execute("PRAGMA foreign_key_check;");
  if (fkCheck.rows.length > 0) {
    console.warn(
      `⚠️ PRAGMA foreign_key_check reported ${fkCheck.rows.length} violations:`,
      fkCheck.rows.slice(0, 5),
    );
  } else {
    console.log(
      "✅ PRAGMA foreign_key_check passed with 0 errors across all tables.",
    );
  }
}
