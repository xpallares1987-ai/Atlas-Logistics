import type { RootState } from "../store";

export const useAuth = () => ({
  tenantId: "atlas-default-tenant",
  user: { uid: "123" },
});
export type { RootState };
