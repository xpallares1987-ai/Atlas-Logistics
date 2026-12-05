/**
 * @file empty-tables.ts
 * @description Deterministic Step 2 database remediation seeder covering 21 baseline Drizzle tables.
 * @module @atlas/backend/db/seeds/remediation/empty-tables
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { client } from "../../index.js";

export async function seedEmptyTables(): Promise<void> {
  console.log(
    "🌱 [Remediation Step 2] Seeding 21 empty Drizzle tables with deterministic domain data...",
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();

  // Fetch canonical parent references
  const companiesRes = await client.execute(
    `SELECT id FROM companies ORDER BY CASE WHEN id = 'c-1' THEN 0 ELSE 1 END LIMIT 10;`,
  );
  const companyIds = companiesRes.rows.map((r) => String(r.id));
  const primaryCompanyId = companyIds[0] || "c-1";

  const carriersRes = await client.execute(
    `SELECT id FROM addresses WHERE address_type IN ('OCA', 'ACA', 'RCA') LIMIT 10;`,
  );
  const carrierIds = carriersRes.rows.map((r) => String(r.id));

  const shipmentsRes = await client.execute(
    `SELECT id FROM shipments ORDER BY CASE WHEN id = 'sh_demo_01' THEN 0 ELSE 1 END LIMIT 15;`,
  );
  const shipmentIds = shipmentsRes.rows.map((r) => String(r.id));
  const primaryShipmentId = shipmentIds[0] || "sh_demo_01";

  const locationsRes = await client.execute(
    `SELECT id FROM locations LIMIT 15;`,
  );
  const locationIds = locationsRes.rows.map((r) => String(r.id));

  const usersRes = await client.execute(`SELECT id FROM users LIMIT 10;`);
  const userIds = usersRes.rows.map((r) => String(r.id));
  const primaryUserId = userIds[0];

  const invoicesRes = await client.execute(`SELECT * FROM invoices LIMIT 10;`);
  const invoiceRows = invoicesRes.rows;

  const ratesRes = await client.execute(
    `SELECT id, baseRate FROM rates LIMIT 10;`,
  );
  const rateRows = ratesRes.rows;

  const assetsRes = await client.execute(
    `SELECT id FROM tracked_assets LIMIT 10;`,
  );
  const assetIds = assetsRes.rows.map((r) => String(r.id));

  // 1. drivers
  const driversData = [
    ["drv_01", "Carlos Mendoza Navarro", "CE + ADR Class 1-9"],
    ["drv_02", "Elena Rostova", "CE + GDP Pharma Certified"],
    ["drv_03", "Javier Ortega Gil", "CE Heavy Intermodal"],
    ["drv_04", "Marcus Vance", "CDL Class A + TWIC + HazMat"],
    ["drv_05", "Hendrik Van Der Berg", "CE + Port Twill Card RTM"],
    ["drv_06", "Mateo Silva Serra", "CE + Reefer Specialist"],
  ];
  for (const [id, name, license] of driversData) {
    await client.execute({
      sql: `INSERT INTO drivers (id, name, license_type, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, license_type = excluded.license_type, updated_at = excluded.updated_at;`,
      args: [id, name, license, nowSec, nowSec],
    });
  }

  // 2. trucks
  const trucksData: [string, string, number][] = [
    ["trk_01", "4892-MKR (ES)", 26000],
    ["trk_02", "7104-LVP (ES)", 26000],
    ["trk_03", "9281-MDF (ES - EV Heavy)", 24500],
    ["trk_04", "NL-88-BVX-4 (RTM)", 28000],
    ["trk_05", "NJ-APMT-4419 (US)", 25400],
    ["trk_06", "3319-KRT (ES - ADR)", 25000],
  ];
  for (const [id, plate, capacity] of trucksData) {
    await client.execute({
      sql: `INSERT INTO trucks (id, plate_number, capacity, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET plate_number = excluded.plate_number, capacity = excluded.capacity, updated_at = excluded.updated_at;`,
      args: [id, plate, capacity, nowSec, nowSec],
    });
  }

  // 3. equipments
  const equipmentsData = [
    ["eqp_01", "MSKU9284712", "40HC", "IN_TRANSIT", locationIds[0] || null],
    ["eqp_02", "MEDU4491823", "40HC", "AVAILABLE", locationIds[1] || null],
    ["eqp_03", "MAEU7718290", "40RF", "IN_USE", locationIds[2] || null],
    ["eqp_04", "CMAU3391045", "20GP", "AVAILABLE", locationIds[3] || null],
    ["eqp_05", "HLXU8821904", "40HC", "MAINTENANCE", locationIds[4] || null],
    ["eqp_06", "ONEU5501928", "45HC", "IN_TRANSIT", locationIds[0] || null],
  ];
  for (const [id, num, type, status, locId] of equipmentsData) {
    await client.execute({
      sql: `INSERT INTO equipments (id, equipment_number, type, status, current_location_id, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET status = excluded.status, current_location_id = excluded.current_location_id, updated_at = excluded.updated_at;`,
      args: [id, num, type, status, locId, nowSec, nowSec],
    });
  }

  // 4. destination_agents (consolidated in addresses registry with address_type = 'AG')

  // 5. inventory_items
  const invItems = [
    [
      "inv_item_01",
      "SKU-ROBO-A1",
      "Industrial 6-Axis Robotic Arm Unit",
      42,
      "WH-VLC-A01",
    ],
    [
      "inv_item_02",
      "SKU-LITH-B4",
      "Lithium-Ion Battery Module 48V (UN3480)",
      120,
      "WH-BCN-DG02",
    ],
    [
      "inv_item_03",
      "SKU-PHAR-C9",
      "Biologic Cold-Chain Vaccine Pallets (+2C/+8C)",
      18,
      "WH-MAD-CC01",
    ],
    [
      "inv_item_04",
      "SKU-SOLR-D2",
      "Monocrystalline Solar Inverter 100kW",
      85,
      "WH-VLC-B04",
    ],
    [
      "inv_item_05",
      "SKU-AERO-E7",
      "CNC Titanium Aerospace Actuators",
      30,
      "WH-MAD-SEC3",
    ],
    [
      "inv_item_06",
      "SKU-PACK-F1",
      "ISO-17712 High Security Bolt Seals Box",
      500,
      "WH-VLC-SEC1",
    ],
  ];
  for (const [id, sku, name, qty, loc] of invItems) {
    await client.execute({
      sql: `INSERT INTO inventory_items (id, sku, name, quantity, location, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET quantity = excluded.quantity, location = excluded.location, updated_at = excluded.updated_at;`,
      args: [id, sku, name, qty, loc, nowSec, nowSec],
    });
  }

  // 6. telemetry_alerts
  if (assetIds.length > 0) {
    const alertsData = [
      [
        "talert_01",
        assetIds[0],
        "CRITICAL",
        "TEMPERATURE_DEVIATION",
        "Reefer return air temperature reached +8.9°C (threshold +8.0°C)",
        "OPEN",
        "8.9 C",
        "8.0 C",
      ],
      [
        "talert_02",
        assetIds[1 % assetIds.length],
        "HIGH",
        "GEOFENCE_BREACH",
        "Container departed authorized corridor near A-7 Km 310",
        "ACKNOWLEDGED",
        "Outside Corridor",
        "Authorized Route",
      ],
      [
        "talert_03",
        assetIds[2 % assetIds.length],
        "MEDIUM",
        "SHOCK_IMPACT",
        "Vertical acceleration spike 4.2G detected during crane handling",
        "RESOLVED",
        "4.2 G",
        "3.0 G",
      ],
      [
        "talert_04",
        assetIds[3 % assetIds.length],
        "LOW",
        "BATTERY_LOW",
        "IoT cellular gateway battery below 20% charge",
        "OPEN",
        "18%",
        "20%",
      ],
    ];
    for (const [
      id,
      assetId,
      sev,
      type,
      msg,
      status,
      metric,
      thresh,
    ] of alertsData) {
      await client.execute({
        sql: `INSERT INTO telemetry_alerts (id, asset_id, severity, alert_type, message, status, metric_value, threshold_value, created_at, resolved_at, resolved_by)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET status = excluded.status, metric_value = excluded.metric_value;`,
        args: [
          id,
          assetId,
          sev,
          type,
          msg,
          status,
          metric,
          thresh,
          nowIso,
          status === "RESOLVED" ? nowIso : null,
          status === "RESOLVED" ? "usr_ops_01" : null,
        ],
      });
    }
  }

  // 7. contracts
  for (let i = 0; i < Math.min(6, companyIds.length); i++) {
    const cid = companyIds[i];
    await client.execute({
      sql: `INSERT INTO contracts (id, company_id, title, valid_from, valid_to, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at;`,
      args: [
        `cnt_msa_2026_0${i + 1}`,
        cid,
        `Master Global Freight & Customs Agreement 2026 #${i + 1}`,
        nowSec - 86400 * 90,
        nowSec + 86400 * 275,
        nowSec,
        nowSec,
      ],
    });
  }

  // 8. exchange_rates
  const fxPairs: [string, string, string, number][] = [
    ["fx_eur_usd", "EUR", "USD", 1.0845],
    ["fx_usd_eur", "USD", "EUR", 0.9221],
    ["fx_eur_gbp", "EUR", "GBP", 0.8412],
    ["fx_eur_cny", "EUR", "CNY", 7.825],
    ["fx_eur_mxn", "EUR", "MXN", 21.45],
    ["fx_eur_jpy", "EUR", "JPY", 163.8],
  ];
  for (const [id, base, target, rate] of fxPairs) {
    await client.execute({
      sql: `INSERT INTO exchange_rates (id, base_currency, target_currency, rate, date)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET rate = excluded.rate, date = excluded.date;`,
      args: [id, base, target, rate, nowSec],
    });
  }

  // 9. rate_tiers & 10. rate_change_logs
  for (let i = 0; i < Math.min(6, rateRows.length); i++) {
    const rId = String(rateRows[i].id);
    const baseAmt = Number(rateRows[i].baseRate || 1500);
    await client.execute({
      sql: `INSERT INTO rate_tiers (id, rate_id, min_weight, max_weight, price_per_kg, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET price_per_kg = excluded.price_per_kg, updated_at = excluded.updated_at;`,
      args: [
        `rtier_0${i + 1}`,
        rId,
        1000,
        15000,
        Number((baseAmt / 1000).toFixed(2)),
        nowSec,
        nowSec,
      ],
    });

    await client.execute({
      sql: `INSERT INTO rate_change_logs (id, rate_id, previous_amount, new_amount, changed_by, reason, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET new_amount = excluded.new_amount, reason = excluded.reason;`,
      args: [
        `rchlog_0${i + 1}`,
        rId,
        Math.round(baseAmt * 0.95),
        baseAmt,
        primaryUserId || null,
        "Q4 Bunker Adjustment Factor (BAF) & EU ETS Tariff Indexation",
        nowSec - i * 3600,
      ],
    });
  }

  // 11. costs & 12. revenues
  for (let i = 0; i < Math.min(8, shipmentIds.length); i++) {
    const sId = shipmentIds[i];
    const vId = carrierIds[i % Math.max(1, carrierIds.length)] || null;
    const costAmt = 1850 + i * 320;
    const revAmt = Math.round(costAmt * 1.28);

    await client.execute({
      sql: `INSERT INTO costs (id, shipment_id, vendor_id, amount, currency, description, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, 'EUR', ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at;`,
      args: [
        `cost_0${i + 1}`,
        sId,
        vId,
        costAmt,
        `Ocean Freight FCL + Origin/Destination THC & Drayage (${sId})`,
        nowSec,
        nowSec,
      ],
    });

    await client.execute({
      sql: `INSERT INTO revenues (id, shipment_id, amount, currency, description, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, 'EUR', ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at;`,
      args: [
        `rev_0${i + 1}`,
        sId,
        revAmt,
        `Door-to-Door Multimodal Freight & Customs Clearance Services (${sId})`,
        nowSec,
        nowSec,
      ],
    });
  }

  // 13. payments & 14. invoice_event_logs
  for (let i = 0; i < Math.min(6, invoiceRows.length); i++) {
    const invId = String(invoiceRows[i].id);
    const amt = Number(invoiceRows[i].amount_cents ?? 0) / 100 || 2450;

    await client.execute({
      sql: `INSERT INTO payments (id, invoice_id, amount, payment_date, reference, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at;`,
      args: [
        `pay_0${i + 1}`,
        invId,
        amt,
        nowSec - i * 86400,
        `SEPA-INST-2026-0098${i + 1}`,
        nowSec,
        nowSec,
      ],
    });

    await client.execute({
      sql: `INSERT INTO invoice_event_logs (id, invoice_id, previous_status, new_status, changed_by, reason, recorded_at)
            VALUES (?, ?, 'PENDING', 'PAID', ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET new_status = excluded.new_status;`,
      args: [
        `invelog_0${i + 1}`,
        invId,
        primaryUserId || null,
        "Automated SEPA XML ISO 20022 camt.054 bank reconciliation match",
        nowSec - i * 43200,
      ],
    });
  }

  // 15. customs_event_logs
  const customsEvents = [
    [
      "cevlog_01",
      primaryShipmentId,
      "ENS_ICS2_SUBMITTED",
      "EU ICS2 Release 3 Entry Summary Declaration MRN accepted",
    ],
    [
      "cevlog_02",
      primaryShipmentId,
      "DUA_REGISTERED",
      "Export SAD/DUA declaration registered with AEAT Valencia Customs",
    ],
    [
      "cevlog_03",
      primaryShipmentId,
      "RISK_CIRCUIT_GREEN",
      "Automated AEAT risk analysis assigned GREEN channel (Immediate Release)",
    ],
    [
      "cevlog_04",
      shipmentIds[1] || primaryShipmentId,
      "DOC_CHECK_ORANGE",
      "Documentary inspection requested for preferential EUR.1 certificate",
    ],
    [
      "cevlog_05",
      shipmentIds[2] || primaryShipmentId,
      "CUSTOMS_CLEARED",
      "Import duty assessment settled and terminal gate-out release authorized",
    ],
    [
      "cevlog_06",
      shipmentIds[3] || primaryShipmentId,
      "T1_TRANSIT_OPENED",
      "NCTS Phase 5 T1 external community transit guarantee activated",
    ],
  ];
  for (const [id, sId, evType, desc] of customsEvents) {
    await client.execute({
      sql: `INSERT INTO customs_event_logs (id, shipment_id, event_type, description, recorded_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET description = excluded.description;`,
      args: [id, sId, evType, desc, nowSec],
    });
  }

  // 16. audit_logs
  const auditEntries = [
    [
      1,
      "shipments",
      primaryShipmentId,
      "UPDATE",
      '{"status":"BOOKED"}',
      '{"status":"IN_TRANSIT"}',
    ],
    [
      2,
      "demurrage_invoices",
      "dinv_sh_demo_01",
      "DISPUTE_FILED",
      '{"status":"OPEN"}',
      '{"status":"DISPUTED"}',
    ],
    [
      3,
      "container_stowage_plans",
      "stow_cnt_msku_9284712",
      "CERTIFY",
      '{"stability_certified":0}',
      '{"stability_certified":1}',
    ],
    [
      4,
      "control_tower_incidents",
      "inc_001",
      "REROUTE_PROPOSED",
      '{"status":"OPEN"}',
      '{"status":"ANALYZING"}',
    ],
    [
      5,
      "ocean_booking_details",
      "bkg_sh_demo_01",
      "VGM_CERTIFIED",
      '{"vgm":"PENDING"}',
      '{"verifiedGrossMassKg":28450}',
    ],
    [
      6,
      "smart_escrow_contracts",
      "sc_sh_demo_01",
      "MILESTONE_RELEASE",
      '{"completed":2}',
      '{"completed":3}',
    ],
  ];
  for (const [id, tbl, recId, act, oldD, newD] of auditEntries) {
    await client.execute({
      sql: `INSERT INTO audit_logs (id, table_name, record_id, action, old_data, new_data, created_at, user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET action = excluded.action, new_data = excluded.new_data;`,
      args: [
        id,
        tbl,
        recId,
        act,
        oldD,
        newD,
        nowSec,
        primaryUserId || "usr_ops_01",
      ],
    });
  }

  // 17. notifications
  if (primaryUserId) {
    const notifs = [
      [
        "notif_01",
        primaryUserId,
        "FMC OSRA 2022 Dispute Filed",
        "Demurrage invoice INV-DEM-2026-9921 ($1,400) placed under formal dispute.",
        0,
      ],
      [
        "notif_02",
        primaryUserId,
        "SOLAS VGM Certified",
        "Container MSKU9284712 verified gross mass certified at 28,450 kg.",
        0,
      ],
      [
        "notif_03",
        primaryUserId,
        "ICS2 Pre-Arrival Cleared",
        "Entry Summary Declaration for shipment sh_demo_01 assigned GREEN circuit.",
        1,
      ],
      [
        "notif_04",
        primaryUserId,
        "3D Stowage Plan Approved",
        "Chief Mate Roberts certified stability & axle load distribution for MSKU9284712.",
        1,
      ],
      [
        "notif_05",
        primaryUserId,
        "Control Tower Alert",
        "Stevedore strike reported at Valencia Port Terminal; 2 intermodal reroutes generated.",
        0,
      ],
    ];
    for (const [id, uId, title, msg, read] of notifs) {
      await client.execute({
        sql: `INSERT INTO notifications (id, user_id, title, message, read, created_at, updated_at, is_deleted, is_active)
              VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
              ON CONFLICT(id) DO UPDATE SET title = excluded.title, message = excluded.message;`,
        args: [id, uId, title, msg, read, nowSec, nowSec],
      });
    }
  }

  // 18. pending_ai_reviews
  const aiReviews = [
    [
      "airev_01",
      primaryShipmentId,
      "/documents/bl_msku9284712.pdf",
      "PENDING_REVIEW",
      '{"confidence":0.97,"extractedHsCode":"8479.89.97","consignee":"American Logistic Hub LLC"}',
    ],
    [
      "airev_02",
      shipmentIds[1] || primaryShipmentId,
      "/documents/commercial_inv_2026_88.pdf",
      "APPROVED",
      '{"confidence":0.99,"invoiceTotalUsd":145000,"incoterm":"CIF"}',
    ],
    [
      "airev_03",
      shipmentIds[2] || primaryShipmentId,
      "/documents/dgd_imdg_un3480.pdf",
      "PENDING_REVIEW",
      '{"confidence":0.94,"unNumber":"UN3480","class":"9","packingGroup":"II"}',
    ],
    [
      "airev_04",
      shipmentIds[3] || primaryShipmentId,
      "/documents/phytosanitary_esalg.pdf",
      "APPROVED",
      '{"confidence":0.98,"origin":"ES","inspectionPassed":true}',
    ],
  ];
  for (const [id, sId, url, status, result] of aiReviews) {
    await client.execute({
      sql: `INSERT INTO pending_ai_reviews (id, shipment_id, document_url, status, result, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET status = excluded.status, result = excluded.result;`,
      args: [id, sId, url, status, result, nowSec, nowSec],
    });
  }

  // 19. platform_gov_command_idempotency_v2
  const idempCmds = [
    [
      "cmd_key_sh_demo_01_create",
      "CreateShipmentCommand",
      primaryShipmentId,
      '{"status":"APPLIED","version":1}',
    ],
    [
      "cmd_key_sh_demo_01_vgm",
      "CertifyContainerVgmCommand",
      "cnt_msku_9284712",
      '{"status":"APPLIED","vgmKg":28450}',
    ],
    [
      "cmd_key_sh_demo_01_stow",
      "CertifyStowagePlanCommand",
      "stow_cnt_msku_9284712",
      '{"status":"APPLIED","balanced":true}',
    ],
    [
      "cmd_key_sh_demo_01_customs",
      "RecordCustomsReleaseCommand",
      primaryShipmentId,
      '{"status":"APPLIED","channel":"GREEN"}',
    ],
  ];
  for (const [key, name, entId, resJson] of idempCmds) {
    await client.execute({
      sql: `INSERT INTO platform_gov_command_idempotency_v2 (command_key, command_name, entity_id, result_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(command_key) DO UPDATE SET result_json = excluded.result_json;`,
      args: [key, name, entId, resJson, nowSec],
    });
  }

  // 20. system_sequences
  const sequences: [string, number, string][] = [
    ["SHIPMENT_SEQ", 10450, "SHP-2026-"],
    ["BOOKING_SEQ", 67200, "BK-2026-"],
    ["INVOICE_SEQ", 89200, "INV-2026-"],
    ["QUOTE_SEQ", 18100, "QT-2026-"],
    ["INCIDENT_SEQ", 850, "INC-2026-"],
    ["DISPUTE_SEQ", 120, "DSP-2026-"],
  ];
  for (const [name, val, prefix] of sequences) {
    await client.execute({
      sql: `INSERT INTO system_sequences (name, current_value, prefix)
            VALUES (?, ?, ?)
            ON CONFLICT(name) DO UPDATE SET current_value = excluded.current_value, prefix = excluded.prefix;`,
      args: [name, val, prefix],
    });
  }

  // 21. workflows
  const workflowsData = [
    [
      "wf_ocean_fcl_export",
      "Standard Ocean FCL Export Lifecycle (DCSA 3.0)",
      "End-to-end BPMN orchestration from booking confirmation and VGM certification to e-BL issuance.",
      '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_OceanFCL"><bpmn:process id="Process_OceanFCL" isExecutable="true"><bpmn:startEvent id="StartEvent_1" name="Booking Confirmed"/><bpmn:task id="Task_VGM" name="SOLAS VGM Verification"/><bpmn:endEvent id="EndEvent_1" name="e-BL Issued"/></bpmn:process></bpmn:definitions>',
      "ACTIVE",
    ],
    [
      "wf_fmc_demurrage_dispute",
      "FMC OSRA 2022 Demurrage Clock-Stop Dispute Workflow",
      "Automated validation of terminal gate-out unavailability and customs holds against carrier D&D invoices.",
      '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_FMC"><bpmn:process id="Process_FMC" isExecutable="true"><bpmn:startEvent id="Start_Invoice" name="D&amp;D Invoice Received"/><bpmn:task id="Task_Audit" name="Clock-Stop Evidence Audit"/><bpmn:endEvent id="End_Dispute" name="FMC Claim Submitted"/></bpmn:process></bpmn:definitions>',
      "ACTIVE",
    ],
    [
      "wf_cold_chain_gdp",
      "EU GDP Pharma Cold Chain Excursion Triage",
      "Real-time IoT thermal excursion detection, Mean Kinetic Temperature (MKT) calculation, and QP release.",
      '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_GDP"><bpmn:process id="Process_GDP" isExecutable="true"><bpmn:startEvent id="Start_Alert" name="Thermal Alert"/><bpmn:task id="Task_MKT" name="Calculate MKT"/><bpmn:endEvent id="End_Release" name="QP Batch Decision"/></bpmn:process></bpmn:definitions>',
      "ACTIVE",
    ],
  ];
  for (const [id, name, desc, xml, status] of workflowsData) {
    await client.execute({
      sql: `INSERT INTO workflows (id, name, description, xml_data, status, created_at, updated_at, is_deleted, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at;`,
      args: [id, name, desc, xml, status, nowSec, nowSec],
    });
  }
}
