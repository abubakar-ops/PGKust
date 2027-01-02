import {
  useState, useEffect, useCallback,
  useRef,
  type ReactNode,
} from "react";
import { login as apiLogin, logout as apiLogout, getMe } from "../api/auth";
import { clearAuthTokens } from "../api/client";
import type { AuthUser } from "../types";
import { AuthContext } from "./auth-context";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem("access")));
  const lifecycle = useRef(0);

  const loadUserForLifecycle = useCallback(async (generation: number) => {
    if (lifecycle.current !== generation || !localStorage.getItem("access")) return;
    try {
      const { data } = await getMe();
      if (lifecycle.current === generation) setUser(data);
    } catch {
      if (lifecycle.current === generation) {
        clearAuthTokens();
        setUser(null);
      }
    } finally {
      if (lifecycle.current === generation) setLoading(false);
    }
  }, []);

  const loadUser = useCallback(
    () => loadUserForLifecycle(lifecycle.current),
    [loadUserForLifecycle],
  );

  useEffect(() => {
    const generation = ++lifecycle.current;
    let active = true;
    void Promise.resolve().then(() => {
      if (active && lifecycle.current === generation) {
        return loadUserForLifecycle(generation);
      }
    });
    return () => {
      active = false;
      if (lifecycle.current === generation) lifecycle.current += 1;
    };
  }, [loadUserForLifecycle]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    const { data } = await apiLogin(email, password);
    localStorage.setItem("access", data.access);
    localStorage.setItem("refresh", data.refresh);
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
    try { await apiLogout(localStorage.getItem("refresh") ?? ""); } catch { /* noop */ }
    clearAuthTokens();
    setUser(null);
  };

  const updateUser = (updatedUser: AuthUser) => setUser(updatedUser);
  const clearSession = () => {
    localStorage.clear();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{
      user, loading, login, logout, loadUser, updateUser, clearSession,
    }}>
      {children}
    </AuthContext.Provider>
  );
}
