/**
 * @file AuthContext.tsx
 * @description Sovereign authentication context managing the cookie-backed user session and MFA challenges.
 * @module @atlas/frontend/contexts/AuthContext
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from "react";
import { resolveApiUrl } from "../hooks/useApiQuery";

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  companyId?: string | null;
}

export interface AuthContextType {
  user: User | null;
  /** Records the signed-in user. The session itself is the httpOnly cookie. */
  login: (user: User) => void;
  logout: () => void;
  verifyMfa: (mfaTicket: string, code: string) => Promise<boolean>;
  isAuthenticated: boolean;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      // The session is the httpOnly `auth_session` cookie, which scripts cannot
      // read; ask the API who we are.
      try {
        const res = await fetch(resolveApiUrl("/api/auth/me"), {
          credentials: "include",
        });

        if (res.ok) {
          const data = await res.json();
          setUser(data.authenticated && data.user ? data.user : null);
        } else if (res.status === 401 || res.status === 403) {
          setUser(null);
        }
      } catch (error) {
        console.error("Auth session check failed", error);
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  const login = (newUser: User) => {
    setUser(newUser);
  };

  const logout = async () => {
    try {
      await fetch(resolveApiUrl("/api/auth/logout"), {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Ignore network errors on logout
    }

    setUser(null);

    const base = import.meta.env.BASE_URL || "/";
    const loginPath = base.endsWith("/") ? `${base}login` : `${base}/login`;
    window.location.href = loginPath;
  };

  const verifyMfa = async (
    mfaTicket: string,
    code: string,
  ): Promise<boolean> => {
    const res = await fetch(resolveApiUrl("/api/auth/totp/validate"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ mfaTicket, code }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Código de verificación inválido");
    }

    login(data.user);
    return true;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        login,
        logout,
        verifyMfa,
        isAuthenticated: !!user,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
