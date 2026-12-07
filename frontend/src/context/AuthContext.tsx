import {
  createContext, useContext, useState, useEffect, useCallback,
  type ReactNode,
} from "react";
import { isAxiosError } from "axios";
import { login as apiLogin, logout as apiLogout, getMe } from "../api/auth";
import { clearAuthTokens, getAccessToken, hasCsrfCookie, refreshAuthToken, setAccessToken } from "../api/client";
import type { AuthUser } from "../types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  sessionError: string;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  loadUser: () => Promise<void>;
  updateUser: (user: AuthUser) => void;
  clearSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");

  const loadUser = useCallback(async () => {
    try {
      if (!getAccessToken()) {
        if (!hasCsrfCookie()) return;
        await refreshAuthToken();
      }
      const { data } = await getMe();
      setUser(data);
      setSessionError("");
    } catch (error) {
      clearAuthTokens();
      setUser(null);
      if (!isAxiosError(error) || (error.response?.status !== 400 && error.response?.status !== 401)) {
        setSessionError("Could not restore your session. Please sign in again.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadUser(); }, [loadUser]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    setSessionError("");
    const { data } = await apiLogin(email, password);
    setAccessToken(data.access);
    try {
      const me = await getMe();
      setUser(me.data);
      return me.data;
    } catch (error) {
      clearAuthTokens();
      setUser(null);
      throw error;
    }
  };

  const logout = async () => {
    await apiLogout();
    setUser(null);
  };

  const updateUser = (updatedUser: AuthUser) => setUser(updatedUser);
  const clearSession = () => {
    clearAuthTokens();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{
      user, loading, sessionError, login, logout, loadUser, updateUser, clearSession,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
