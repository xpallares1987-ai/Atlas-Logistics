/**
 * @file types.ts
 * @description Shared TypeScript types for master address entities and nested contacts.
 * @module @atlas/backend/db/seeds/addresses/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { addresses, addressContacts } from "../../schema/core.js";

export type AddressTypeInsert = (typeof addresses.$inferInsert)["addressType"];
export type VerificationStatusInsert =
  (typeof addresses.$inferInsert)["verificationStatus"];
export type ContactRoleInsert =
  (typeof addressContacts.$inferInsert)["roleCategory"];

export interface SeedAddressContact {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly phone?: string;
  readonly mobile?: string;
  readonly roleCategory: string;
  readonly jobTitle?: string;
  readonly isPrimary?: boolean;
}

export interface SeedAddressEntity {
  readonly id: string;
  readonly companyId: string;
  readonly addressType: string;
  readonly companyName: string;
  readonly tradeName?: string;
  readonly taxId?: string;
  readonly street1: string;
  readonly street2?: string;
  readonly zipCode: string;
  readonly city: string;
  readonly federalState?: string;
  readonly country: string;
  readonly unLocode?: string;
  readonly lat?: number;
  readonly lon?: number;
  readonly formattedAddress?: string;
  readonly verificationStatus?: string;
  readonly verificationProvider?: string;
  readonly isDefaultShipper?: boolean;
  readonly isDefaultConsignee?: boolean;
  readonly isDefaultNotify?: boolean;
  readonly notes?: string;
  readonly contacts?: readonly SeedAddressContact[];
}
