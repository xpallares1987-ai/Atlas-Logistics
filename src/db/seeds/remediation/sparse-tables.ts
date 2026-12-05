/**
 * @file sparse-tables.ts
 * @description Deterministic Step 3 database remediation seeder enriching sparse operational tables.
 * @module @atlas/backend/db/seeds/remediation/sparse-tables
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { client } from "../../index.js";

export async function enrichSparseTables(): Promise<void> {
  console.log(
    "📦 [Remediation Step 3] Enriching sparse tables (container_stowage_plans, demurrage_invoices, etc.)...",
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  // Fetch valid containers & shipments for container_stowage_plans
  const containersRes = await client.execute(`
    SELECT id, shipment_id
    FROM shipment_containers
    WHERE id != 'cnt_msku_9284712'
    LIMIT 6;
  `);

  const extraStowagePlans = [
    {
      id: "stow_cnt_02_40hc",
      cargoWeight: 22100,
      maxPayload: 28450,
      tareWeight: 3950,
      volUtil: 81.2,
      wtUtil: 77.7,
      cog: JSON.stringify({
        x: -0.02,
        y: 1.08,
        z: 0.05,
        deviationMm: 22,
        isBalanced: true,
      }),
      axle: JSON.stringify({
        steerAxleKg: 5650,
        driveAxleKg: 15800,
        trailerTridemKg: 20100,
        gcvwKg: 41550,
        isCompliant: true,
        maxLegalGcvwKg: 44000,
      }),
      seq: JSON.stringify([
        {
          id: "ci_201",
          label: "Automotive Stamping Dies A",
          x: -0.5,
          y: 0.7,
          z: -3.8,
          width: 1.1,
          height: 1.2,
          depth: 1.4,
          weight: 5800,
          color: "#3b82f6",
        },
        {
          id: "ci_202",
          label: "Automotive Stamping Dies B",
          x: 0.5,
          y: 0.7,
          z: -3.8,
          width: 1.1,
          height: 1.2,
          depth: 1.4,
          weight: 5800,
          color: "#60a5fa",
        },
        {
          id: "ci_203",
          label: "EV Battery Enclosures Crate",
          x: 0.0,
          y: 0.9,
          z: 0.4,
          width: 2.1,
          height: 1.5,
          depth: 2.2,
          weight: 6200,
          color: "#10b981",
        },
        {
          id: "ci_204",
          label: "Powertrain Control Modules",
          x: 0.0,
          y: 0.8,
          z: 3.6,
          width: 2.0,
          height: 1.4,
          depth: 1.8,
          weight: 4300,
          color: "#f59e0b",
        },
      ]),
    },
    {
      id: "stow_cnt_03_20gp",
      cargoWeight: 19800,
      maxPayload: 21700,
      tareWeight: 2300,
      volUtil: 76.4,
      wtUtil: 91.2,
      cog: JSON.stringify({
        x: 0.01,
        y: 0.95,
        z: -0.04,
        deviationMm: 18,
        isBalanced: true,
      }),
      axle: JSON.stringify({
        steerAxleKg: 5400,
        driveAxleKg: 15200,
        trailerTridemKg: 18900,
        gcvwKg: 39500,
        isCompliant: true,
        maxLegalGcvwKg: 44000,
      }),
      seq: JSON.stringify([
        {
          id: "ci_301",
          label: "Copper Cathode Bundles #1",
          x: -0.5,
          y: 0.5,
          z: -1.5,
          width: 1.0,
          height: 0.9,
          depth: 1.2,
          weight: 6600,
          color: "#f97316",
        },
        {
          id: "ci_302",
          label: "Copper Cathode Bundles #2",
          x: 0.5,
          y: 0.5,
          z: -1.5,
          width: 1.0,
          height: 0.9,
          depth: 1.2,
          weight: 6600,
          color: "#fb923c",
        },
        {
          id: "ci_303",
          label: "Industrial Transformer Core",
          x: 0.0,
          y: 0.8,
          z: 1.4,
          width: 1.8,
          height: 1.4,
          depth: 1.6,
          weight: 6600,
          color: "#6366f1",
        },
      ]),
    },
    {
      id: "stow_cnt_04_40rf",
      cargoWeight: 18400,
      maxPayload: 27700,
      tareWeight: 4800,
      volUtil: 88.5,
      wtUtil: 66.4,
      cog: JSON.stringify({
        x: 0.0,
        y: 1.12,
        z: 0.02,
        deviationMm: 14,
        isBalanced: true,
      }),
      axle: JSON.stringify({
        steerAxleKg: 5500,
        driveAxleKg: 14900,
        trailerTridemKg: 19200,
        gcvwKg: 39600,
        isCompliant: true,
        maxLegalGcvwKg: 44000,
      }),
      seq: JSON.stringify([
        {
          id: "ci_401",
          label: "Biopharma Euro-Pallets Row 1",
          x: -0.5,
          y: 0.9,
          z: -3.5,
          width: 1.0,
          height: 1.6,
          depth: 2.4,
          weight: 4600,
          color: "#06b6d4",
        },
        {
          id: "ci_402",
          label: "Biopharma Euro-Pallets Row 2",
          x: 0.5,
          y: 0.9,
          z: -3.5,
          width: 1.0,
          height: 1.6,
          depth: 2.4,
          weight: 4600,
          color: "#22d3ee",
        },
        {
          id: "ci_403",
          label: "Cold-Chain Insulin Kits Row 3",
          x: -0.5,
          y: 0.9,
          z: 1.8,
          width: 1.0,
          height: 1.6,
          depth: 2.4,
          weight: 4600,
          color: "#0ea5e9",
        },
        {
          id: "ci_404",
          label: "Cold-Chain Insulin Kits Row 4",
          x: 0.5,
          y: 0.9,
          z: 1.8,
          width: 1.0,
          height: 1.6,
          depth: 2.4,
          weight: 4600,
          color: "#38bdf8",
        },
      ]),
    },
    {
      id: "stow_cnt_05_eccentric",
      cargoWeight: 26800,
      maxPayload: 28450,
      tareWeight: 3950,
      volUtil: 91.0,
      wtUtil: 94.2,
      cog: JSON.stringify({
        x: 0.19,
        y: 1.34,
        z: 0.45,
        deviationMm: 142,
        isBalanced: false,
      }),
      axle: JSON.stringify({
        steerAxleKg: 6100,
        driveAxleKg: 17900,
        trailerTridemKg: 23200,
        gcvwKg: 47200,
        isCompliant: false,
        maxLegalGcvwKg: 44000,
      }),
      seq: JSON.stringify([
        {
          id: "ci_501",
          label: "Heavy Turbine Rotor Assembly",
          x: 0.35,
          y: 1.1,
          z: -2.0,
          width: 1.5,
          height: 1.9,
          depth: 2.8,
          weight: 14200,
          color: "#ef4444",
        },
        {
          id: "ci_502",
          label: "Steel Counterweight Skids",
          x: -0.4,
          y: 0.6,
          z: 2.2,
          width: 1.2,
          height: 1.0,
          depth: 2.0,
          weight: 7600,
          color: "#f97316",
        },
        {
          id: "ci_503",
          label: "Auxiliary Control Cabinets",
          x: 0.4,
          y: 0.8,
          z: 3.8,
          width: 1.1,
          height: 1.5,
          depth: 1.4,
          weight: 5000,
          color: "#eab308",
        },
      ]),
    },
  ];

  for (
    let i = 0;
    i < Math.min(extraStowagePlans.length, containersRes.rows.length);
    i++
  ) {
    const cnt = containersRes.rows[i];
    const plan = extraStowagePlans[i];
    await client.execute({
      sql: `INSERT INTO container_stowage_plans (
              id, container_id, shipment_id, total_cargo_weight_kg, max_payload_kg, tare_weight_kg,
              volume_utilization_percent, weight_utilization_percent, center_of_gravity_json,
              axle_load_distribution_json, stability_certified, certified_by, certified_at,
              stowage_sequence_json, created_at, updated_at, is_deleted, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET
              total_cargo_weight_kg = excluded.total_cargo_weight_kg,
              center_of_gravity_json = excluded.center_of_gravity_json,
              stowage_sequence_json = excluded.stowage_sequence_json,
              updated_at = excluded.updated_at;`,
      args: [
        plan.id,
        String(cnt.id),
        String(cnt.shipment_id),
        plan.cargoWeight,
        plan.maxPayload,
        plan.tareWeight,
        plan.volUtil,
        plan.wtUtil,
        plan.cog,
        plan.axle,
        i === 3 ? 0 : 1,
        i === 3 ? null : "Loadmaster Elena Vance (CTU Code Auditor)",
        i === 3 ? null : nowSec,
        plan.seq,
        nowSec,
        nowSec,
      ],
    });
  }

  // Enrich demurrage_invoices (add 4 more realistic FMC demurrage invoices)
  const shipmentsRes = await client.execute(
    `SELECT id FROM shipments WHERE id != 'sh_demo_01' LIMIT 6;`,
  );
  const sIds = shipmentsRes.rows.map((r) => String(r.id));
  if (sIds.length >= 4) {
    const extraDemInvoices = [
      [
        "dinv_02",
        sIds[0],
        "INV-DEM-2026-9922",
        "MEDU4491823",
        "MSCU",
        "MSC Mediterranean Shipping Co.",
        "BL-MSCU-2026-7712",
        "Port of Rotterdam (NLRTM)",
        "Rotterdam World Gateway (RWG)",
        5,
        160,
        1120,
        "AUDITED",
        1,
      ],
      [
        "dinv_03",
        sIds[1],
        "INV-DEM-2026-9923",
        "CMAU3391045",
        "CMDU",
        "CMA CGM S.A.",
        "BL-CMDU-2026-8834",
        "Port of Valencia (ESVLC)",
        "CSP Iberian Valencia Terminal",
        7,
        145,
        870,
        "DISPUTED",
        0,
      ],
      [
        "dinv_04",
        sIds[2],
        "INV-DEM-2026-9924",
        "HLXU8821904",
        "HLCU",
        "Hapag-Lloyd AG",
        "BL-HLCU-2026-5519",
        "Port of Hamburg (DEHAM)",
        "HHLA Container Terminal Altenwerder",
        4,
        190,
        950,
        "MITIGATED",
        1,
      ],
      [
        "dinv_05",
        sIds[3],
        "INV-DEM-2026-9925",
        "ONEU5501928",
        "ONEY",
        "Ocean Network Express",
        "BL-ONEY-2026-3390",
        "Port of Savannah (USSAV)",
        "Garden City Terminal",
        4,
        210,
        1680,
        "DISPUTED",
        0,
      ],
    ];
    for (const [
      id,
      sId,
      invNum,
      cntNum,
      scac,
      cName,
      bl,
      pod,
      term,
      freeDays,
      rate,
      total,
      status,
      fmc,
    ] of extraDemInvoices) {
      await client.execute({
        sql: `INSERT INTO demurrage_invoices (
                id, shipment_id, invoice_number, container_number, carrier_scac, carrier_name,
                bill_of_lading, pod, terminal_name, vessel_discharge_date, gate_in_date,
                available_date, free_time_start_date, free_time_end_date, free_days_granted,
                daily_rate_usd, total_invoiced_usd, status, fmc_compliant, tariff_tiers_json,
                created_at, updated_at, is_deleted, is_active
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-10-20T08:00:00Z', '2026-10-20T10:00:00Z',
                        '2026-10-20T14:00:00Z', '2026-10-21T00:00:00Z', '2026-10-25T23:59:59Z',
                        ?, ?, ?, ?, ?, '[{"fromDay":1,"toDay":5,"dailyRate":160,"currency":"USD"}]', ?, ?, 0, 1)
              ON CONFLICT(id) DO UPDATE SET status = excluded.status, total_invoiced_usd = excluded.total_invoiced_usd;`,
        args: [
          id,
          sId,
          invNum,
          cntNum,
          scac,
          cName,
          bl,
          pod,
          term,
          freeDays,
          rate,
          total,
          status,
          fmc,
          nowSec,
          nowSec,
        ],
      });
    }
  }

  // Enrich ocean_booking_details
  const bookingsRes = await client.execute(
    `SELECT id FROM bookings WHERE id != 'bk_demo_01' LIMIT 4;`,
  );
  const bIds = bookingsRes.rows.map((r) => String(r.id));
  for (let i = 0; i < Math.min(3, bIds.length, sIds.length); i++) {
    await client.execute({
      sql: `INSERT INTO ocean_booking_details (
              id, booking_id, shipment_id, carrier_scac, service_contract_number,
              cargo_cut_off, vcs_cut_off, doc_cut_off, si_cut_off, si_status, draft_bl_status,
              hazardous_declaration, special_instructions, vgm_json, created_at, updated_at, is_deleted, is_active
            ) VALUES (?, ?, ?, ?, ?, '2026-11-15T18:00:00Z', '2026-11-16T12:00:00Z', '2026-11-16T16:00:00Z', '2026-11-17T10:00:00Z',
                      'SUBMITTED', 'APPROVED', '{"isHazardous":false}', 'Under-deck stowage away from boilers.',
                      '{"verifiedGrossMassKg":24200,"sealNumber":"ISO-17712-H-99120","certifiedBy":"Atlas Terminal Scale"}', ?, ?, 0, 1)
            ON CONFLICT(id) DO UPDATE SET si_status = excluded.si_status, updated_at = excluded.updated_at;`,
      args: [
        `obkg_extra_0${i + 1}`,
        bIds[i],
        sIds[i],
        i % 2 === 0 ? "MAEU" : "CMDU",
        `SC-GLOBAL-2026-00${i + 1}`,
        nowSec,
        nowSec,
      ],
    });
  }

  // Enrich smart_escrow_contracts
  for (let i = 0; i < Math.min(3, sIds.length); i++) {
    await client.execute({
      sql: `INSERT INTO smart_escrow_contracts (
              id, shipment_id, title, description, carrier_scac, shipper_name, consignee_name,
              escrow_amount_eur, escrow_status, ebl_data_json, milestones_data_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'Iberia Global Exports S.L.', 'Northern Europe Distribution GmbH',
                      ?, 'MILESTONE_IN_PROGRESS',
                      '{"eblNumber":"BL-ATLS-2026-9910","status":"ISSUED"}',
                      '{"EBL_ISSUED":{"title":"e-BL Issued","percentage":30,"completed":true},"CUSTOMS_CLEARED":{"title":"Customs Cleared","percentage":70,"completed":false}}',
                      ?, ?)
            ON CONFLICT(id) DO UPDATE SET escrow_amount_eur = excluded.escrow_amount_eur, updated_at = excluded.updated_at;`,
      args: [
        `sc_extra_0${i + 1}`,
        sIds[i],
        `MLETR Trade Escrow #${i + 2} — Automated DCSA Milestone Settlement`,
        "Programmable escrow governed by DCSA 3.0 event oracle and AEAT customs levante.",
        i % 2 === 0 ? "MAEU" : "HLCU",
        88500 + i * 15000,
        nowMs,
        nowMs,
      ],
    });
  }

  // Enrich erp_purchase_orders
  for (let i = 0; i < Math.min(3, sIds.length); i++) {
    await client.execute({
      sql: `INSERT INTO erp_purchase_orders (
              id, po_number, erp_system, shipment_id, vendor_name, company_code, purchasing_group,
              total_amount, currency, status, line_items_json, grn_number, freight_accrual_doc_number, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, '1000', 'P02', ?, 'EUR', 'THREE_WAY_MATCHED',
                      '[{"material":"MAT-SERVO-X","description":"High-Torque Servo Actuators","quantity":200,"unitPriceEur":420,"netValueEur":84000}]',
                      ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at;`,
      args: [
        `po_extra_0${i + 1}`,
        `450099100${i + 1}`,
        i % 2 === 0 ? "SAP_S4HANA" : "ORACLE_NETSUITE",
        sIds[i],
        `Precision Components Partner #${i + 1}`,
        84000 + i * 12000,
        `500029100${i + 1}`,
        `490028100${i + 1}`,
        nowMs,
        nowMs,
      ],
    });
  }

  // Enrich carta_porte_declarations
  for (let i = 0; i < Math.min(2, sIds.length); i++) {
    await client.execute({
      sql: `INSERT INTO carta_porte_declarations (
              id, shipment_id, id_ccp, transporte_tipo, rfc_emisor, rfc_receptor,
              origen_json, destino_json, vehiculo_json, operador_json, mercancias_json,
              rvc_percentage, immex_pedimento_tipo, customs_dwell_hours_predicted, status, created_at, updated_at
            ) VALUES (?, ?, ?, 'AUTOTRANSPORTE_FEDERAL', 'TLM010101XYZ', 'AME981012ABC',
                      '{"tipoUbicacion":"Origen","nombre":"Monterrey Industrial Park"}',
                      '{"tipoUbicacion":"Destino","nombre":"Laredo World Trade Bridge TX"}',
                      '{"configVehicular":"T3S2","placa":"84-BB-9C"}',
                      '{"nombre":"Ricardo Garza","numLicencia":"LIC-FED-NL-0412"}',
                      '[{"descripcion":"Automotive Wiring Harnesses","cantidad":320,"pesoKg":18500}]',
                      82.4, 'IN', 2.8, 'STAMPED', ?, ?)
            ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at;`,
      args: [
        `cp_extra_0${i + 1}`,
        sIds[i],
        `CCC99X88A77B66C55D44E33F22G11H0${i + 1}`,
        nowMs,
        nowMs,
      ],
    });
  }

  // Enrich fuel_eu_pools & link fuel_eu_penalties_ledger.pool_offset_id
  await client.execute({
    sql: `INSERT INTO fuel_eu_pools (
            id, pool_code, pool_name, reporting_year, managing_operator_name,
            total_enrolled_vessels_count, consolidated_net_compliance_balance_gco2eq,
            is_pool_compliant_zero_penalty, status, remarks, created_at, updated_at
          ) VALUES (
            'pool_atlantic_bio_2026', 'POOL-2026-ATLANTIC-BIO', 'Atlantic Bio-LNG & E-Methanol Compliance Pool 2026',
            2026, 'Atlas Maritime Fleet Management S.A.', 4, 240500, 1, 'VERIFIED_THETIS_MRV',
            'Article 21 Regulation (EU) 2023/1805 verified pooling arrangement across 4 container vessels.',
            ?, ?
          )
          ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at;`,
    args: [nowIso, nowIso],
  });

  await client.execute(`
    UPDATE fuel_eu_penalties_ledger
    SET pool_offset_id = 'pool_atlas_green_2025'
    WHERE pool_offset_id IS NULL;
  `);
}
