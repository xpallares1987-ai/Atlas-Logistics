# ADR 0072: Autonomous Inland Logistics Hub Dry Port (ICD) Rail-Sea Intermodal Slot Allocator

## Status
Accepted

## Date
2026-12-01

## Context
Inland Container Depots (ICD) and Dry Ports (e.g., Puerto Seco de Coslada, Terminal Marítima de Zaragoza tmZ, Duisburg DIT) serve as critical intermodal consolidation hubs connecting congested seaport maritime terminals (e.g., Port of Valencia, Port of Barcelona, Port of Rotterdam) with continental railway networks:
1. **Rail-Sea Synchronization & Maritime Cut-Off Clocks**:
   - Outbound export containers loaded onto rail shuttle trains must arrive at the seaport prior to vessel Cargo Cut-Off (Closing Time / CY Cut-Off).
   - Inbound import containers discharged from deep-sea vessels must be matched to inland shuttle train capacity (TEU slots and gross train weight limits, e.g., 750m / 1,400 tonnes) to prevent port demurrage.
2. **Customs Bonded Inland Clearance (ADT / DDA)**:
   - Dry ports operate under customs bonded regimes: Temporary Storage Facilities (ADT - Almacén de Depósito Temporal) and Customs Warehouses (DDA - Depósito Distinto del Aduanero).
   - Containers moved from seaport terminals under summary transit declarations must clear customs at the dry port gate or undergo electronic release verification prior to rail departure.
3. **Reach Stacker & Gantry Crane Move Optimization**:
   - Shuffling containers in dry port ground slots incurs equipment fuel costs, dwell delays, and rail slot misses.
   - Ground slot allocation must sequence containers based on destination port quay crane sequence, dangerous goods (IMDG segregation), and gross weight balancing across wagon bogies.

Prior to ADR 0072, dry port rail shuttle allocations and seaport slot matching were handled manually via disjointed emails and daily spreadsheet exchanges, resulting in missed vessel cut-offs, excess rail dwell fees, and seaport gate congestion.

## Decision
We implement the **Autonomous Inland Logistics Hub Dry Port (ICD) Rail-Sea Intermodal Slot Allocator** within the core SCM domain (`src/scm/engines/dry-port-intermodal-allocator.engine.ts`), supported by Fastify API routes (`src/modules/intermodal/dry-port-allocator.routes.ts`) and an interactive dispatcher tab (`packages/frontend/src/components/RailFreight/Tab/DryPortSlotAllocator.tsx`).

### Architectural Workflow
```mermaid
flowchart TD
    subgraph Input ["Seaport & Inland Data Feeds"]
        VESSEL["Maritime Vessel Schedule (Port, ETA, Closing / Cut-Off Time)"]
        CONTAINERS["Container Roster (TEU, Gross Weight, IMDG Class, Customs Status: ADT/CLEARED)"]
        TRAIN["Rail Shuttle Service (Departure ICD, Max TEU, Max Gross Tons, Target Seaport)"]
    end

    subgraph Engine ["Dry Port Slot Allocator Engine"]
        TIME["Cut-Off Window Validator (Transit Time + Port Gate Buffer)"]
        WEIGHT["Train Gross Mass & Wagon Axle Balancing (TEN-T 750m Limits)"]
        CUSTOMS["Customs Clearance & Bonded Gate Hold Check (ADT / NCTS T1)"]
        STACK["Stack Move Minimizer (Crane Moves per TEU Loaded)"]
    end

    subgraph Output ["Allocated Manifest & Outbox"]
        STATUS["Allocation Status (SCHEDULED_ON_TIME / TIGHT_WINDOW_ALERT / CUT_OFF_BREACH)"]
        PLAN["Train Wagon Loading Sequence Plan (Stowage Matrix)"]
        OUT["Port Community System (PCS) & Railway Undertaking Outbox Dispatch"]
    end

    VESSEL --> TIME
    TRAIN --> TIME
    CONTAINERS --> WEIGHT
    CONTAINERS --> CUSTOMS
    TIME --> STACK
    WEIGHT --> STACK
    CUSTOMS --> STACK
    STACK --> STATUS
    STATUS --> PLAN
    STATUS --> OUT
```

1. **Deterministic Cut-Off & Buffer Time Evaluation**:
   - Calculates estimated train arrival at seaport ($ETA_{port} = ETD_{icd} + \text{Transit Hours}$).
   - Verifies safety buffer against maritime vessel cut-off:
     $$\text{Buffer} = T_{\text{cut-off}} - ETA_{port}$$
   - Classifies booking window:
     - `SCHEDULED_SAFE` ($\ge 4$ hours buffer).
     - `TIGHT_WINDOW_EXPEDITE` ($2$ to $3.9$ hours buffer).
     - `REJECTED_CUT_OFF_BREACH` ($< 2$ hours buffer).

2. **Wagon TEU & Gross Mass Constraint Solver**:
   - Enforces max train TEU capacity (e.g., 60 TEU) and max payload gross tonnage (e.g., 1,400 tonnes).
   - Validates customs release (ADT summary declaration discharged or transit guarantee active).

3. **Fastify Backend API**:
   - `GET /api/v1/intermodal/dry-port/shuttles`: Lists active rail-sea shuttle services and dry port terminals.
   - `POST /api/v1/intermodal/dry-port/allocate-slots`: Allocates container roster to shuttle train, producing load manifest and cut-off status.

4. **Frontend Operations UI**:
   - Interactive cockpit tab within Rail Freight module providing live shuttle capacity gauges, container allocation matrix, cut-off timeline visualizer, and PCS outbox dispatches.

## Consequences

### Positive
- Prevents missed vessel cut-offs through automated buffer verification.
- Maximizes train utilization while respecting TEN-T axle load limits.
- Guarantees customs compliance for inland bonded movements (ADT/DDA).

### Negative
- Requires real-time synchronization with seaport Port Community Systems (PCS) for accurate cut-off amendments.
