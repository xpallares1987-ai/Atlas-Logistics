/**
 * @file types.ts
 * @description Form, contact, corporate group and props contracts for the address modal.
 * @module @atlas/ui/components/Modal/Address/types
 * @see ../Address.tsx
 */

export interface ContactFormItem {
  id?: string;
  fullName: string;
  email: string;
  phone?: string;
  mobile?: string;
  roleCategory: string;
  jobTitle?: string;
  isPrimary: boolean;
}

export interface AddressFormData {
  id?: string;
  companyId?: string;
  addressType: string;
  companyName: string;
  tradeName?: string;
  taxId?: string;
  street1: string;
  street2?: string;
  zipCode: string;
  city: string;
  federalState?: string;
  country: string;
  unLocode?: string;
  isDefaultShipper?: boolean;
  isDefaultConsignee?: boolean;
  isDefaultNotify?: boolean;
  notes?: string;
  lat?: number | null;
  lon?: number | null;
  formattedAddress?: string | null;
  verificationStatus?: string | null;
  verificationProvider?: string | null;
  contacts?: ContactFormItem[];
}

export interface CorporateGroupOption {
  id: string;
  name: string;
  groupCode?: string | null;
}

export interface SmartAddressSuggestion {
  id?: string;
  subtitle?: string;
  street1?: string;
  title?: string;
  zipCode?: string;
  city?: string;
  federalState?: string;
  country?: string;
  lat?: number | null;
  lon?: number | null;
  formattedAddress?: string;
  provider?: string;
}

export interface UnlocodeSuggestion {
  location: string;
  name?: string;
  country?: string;
}

export type AddressVerificationStatus =
  "VERIFIED" | "MANUAL_UNVERIFIED" | "NOT_CHECKED";

export interface AddressModalProps {
  isOpen: boolean;
  onClose: () => void;
  addressToEdit?: AddressFormData | null;
  onSuccess?: (savedAddress: Record<string, unknown>) => void;
  companyId?: string;
  canManageCorporateGroups?: boolean;
  corporateGroups?: CorporateGroupOption[];
}
