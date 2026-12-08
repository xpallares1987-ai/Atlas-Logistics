/**
 * @file index.ts
 * @description Domain interfaces for the Addresses Hub & Maritime Directory.
 * @module @atlas/frontend/components/Addresses/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export interface LinkedAddressSummary {
  id: string;
  companyName?: string;
  city?: string;
  country?: string;
  addressType?: string;
}

export interface CorporateGroupRecord {
  id: string;
  name: string;
  corporateTaxId?: string;
  groupCode?: string;
  sector?: string;
  headquartersCountry?: string;
  addressCount?: number;
  creditLimit?: number | string;
  linkedAddresses?: LinkedAddressSummary[];
  [key: string]: unknown;
}

export interface AddressContact {
  id?: string;
  name?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  role?: string;
  roleCategory?: string;
  isPrimary?: boolean;
}

export interface AddressRecord {
  id: string;
  companyName: string;
  tradeName?: string;
  addressType: string;
  taxId?: string;
  street?: string;
  street1?: string;
  street2?: string;
  city: string;
  state?: string;
  federalState?: string;
  postalCode?: string;
  zipCode?: string;
  country: string;
  unlocode?: string;
  unLocode?: string;
  companyId?: string | null;
  corporateGroupName?: string | null;
  verificationStatus?: string;
  verificationProvider?: string;
  lat?: number | string | null;
  lon?: number | string | null;
  isDefaultShipper?: boolean;
  isDefaultConsignee?: boolean;
  isDefaultNotify?: boolean;
  contacts?: AddressContact[];
  [key: string]: unknown;
}
