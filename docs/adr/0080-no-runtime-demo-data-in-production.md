# ADR 0080: No Runtime Demo Data or Simulated Integrations in Production

## Status

Accepted

## Date

2026-12-09

## Context

The 2026-12-08 code audit found several read and write paths that produced data nobody entered:

- GET routes for bookings, demurrage, LCL and warehouse traffic, and the Operations Cockpit projector, inserted demo companies, shipments and work items on first use (`ensureOperationsSeedData`, `ensureScmDemoSeedData`), also in production.
- The NCTS Phase 5 transit service filed against the customs gateway simulator and stored its MRN and "released for transit" status. The ERP hub answered from a local SAP / NetSuite / Dynamics simulator and logged the results as successful syncs.
- The carrier booking worker accepted 90% of bookings at random with an invented vessel and voyage; the rates worker returned hard-coded prices when a lane had none; public tracking invented gate-in and loading milestones; declarations got random DUA numbers.

These results look real to users and to downstream accounting.

## Decision

Two switches in `src/lib/demo-data.ts`, both **off in production and on in development and tests** by default:

| Switch                          | Variable                                 | Controls                                                              |
| ------------------------------- | ---------------------------------------- | --------------------------------------------------------------------- |
| `isRuntimeDemoDataEnabled()`    | `ATLAS_DEMO_DATA=true\|false`            | Demo rows inserted by read paths                                      |
| `isSandboxIntegrationEnabled()` | `ATLAS_SANDBOX_INTEGRATIONS=true\|false` | Answers from the customs gateway simulator (NCTS) and the ERP sandbox |

When sandbox integrations are off, NCTS departure and arrival calls and ERP simulator writes answer `503` with `code: "INTEGRATION_NOT_CONNECTED"`, and ERP connector status reports `OFFLINE`. Setting a variable to `true` in production is an explicit choice for a demo environment.

Independently of the switches:

- The carrier booking worker raises `CARRIER_REJECTION` ("no booking API connected") instead of simulating a confirmation; the process takes its manual follow-up path.
- The rates worker returns `status: "NO_RATES_FOUND"` with no rates when a lane has no contracted rate.
- Public tracking returns only recorded milestones (`shipment_event_logs`).
- A declaration has no DUA number until AEAT assigns one; documents print `PENDIENTE DE ADMISIÓN`.

## Consequences

- Production shows empty states where it used to show demo content. Demo or staging environments set `ATLAS_DEMO_DATA=true` and `ATLAS_SANDBOX_INTEGRATIONS=true`.
- Connecting a real carrier, NCTS or ERP transport means replacing the simulator call, not toggling a flag.
