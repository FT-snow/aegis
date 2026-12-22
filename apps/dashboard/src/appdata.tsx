import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, apiRequest, errorMessage } from "./api";
import type { Approval, User, Wallet } from "./types";
import { useRouter } from "./router";
import { getDemoUser, getDemoWallets, isDemoMode, startDemoMode, stopDemoMode } from "./demo";

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

interface AppDataValue {
  authStatus: AuthStatus;
  authError: string;
  demoMode: boolean;
  refreshVersion: number;
  user: User | null;
  sessionExpiresAt: number | null;
  wallets: Wallet[];
  walletsLoading: boolean;
  walletsError: string;
  /** Approval requests across the workspace; null until the first load finishes. */
  approvals: Approval[] | null;
  approvalsError: string;
  refresh: () => void;
  signIn: (user: User, csrfToken?: string) => void;
  signOut: () => Promise<void>;
}

const AppDataContext = createContext<AppDataValue | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { navigate } = useRouter();
  const [authStatus, setAuthStatus] = useState<AuthStatus>(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/demo") startDemoMode();
    return isDemoMode() ? "authenticated" : "loading";
  });
  const [authError, setAuthError] = useState("");
  const [user, setUser] = useState<User | null>(() => isDemoMode() ? getDemoUser() : null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [wallets, setWallets] = useState<Wallet[]>(() => isDemoMode() ? getDemoWallets() : []);
  const [walletsLoading, setWalletsLoading] = useState(false);
  const [walletsError, setWalletsError] = useState("");
  const [approvals, setApprovals] = useState<Approval[] | null>(null);
  const [approvalsError, setApprovalsError] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    if (isDemoMode()) {
      setUser(getDemoUser());
      setAuthError("");
      setAuthStatus("authenticated");
      return;
    }
    let current = true;
    apiRequest<{ user?: User; expiresAt?: number }>("/auth/me")
      .then((response) => {
        if (!current) return;
        if (!response?.user || typeof response.user.id !== "string" || typeof response.user.email !== "string") {
          setAuthStatus("unauthenticated");
          setAuthError("The API returned a successful response without an authentication record. Confirm the deployed /api/auth/me route is reaching aegis-api.");
          return;
        }
        setUser(response.user);
        setSessionExpiresAt(typeof response.expiresAt === "number" ? response.expiresAt : null);
        setAuthError("");
        setAuthStatus("authenticated");
      })
      .catch((error: unknown) => {
        if (!current) return;
        setAuthStatus("unauthenticated");
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          setAuthError("");
          return;
        }
        setAuthError(errorMessage(error));
      });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (isDemoMode()) {
      setWallets(getDemoWallets());
      setWalletsError("");
      setWalletsLoading(false);
      return;
    }
    let current = true;
    setWalletsLoading(true);
    setWalletsError("");
    apiRequest<{ wallets: Wallet[] }>("/wallets")
      .then((response) => {
        if (!current) return;
        setWallets(Array.isArray(response.wallets) ? response.wallets : []);
      })
      .catch((error: unknown) => {
        if (!current) return;
        if (error instanceof ApiError && error.status === 401) {
          setUser(null);
          setAuthStatus("unauthenticated");
          navigate("/login", { replace: true });
          return;
        }
        setWalletsError(errorMessage(error));
        setWallets([]);
      })
      .finally(() => { if (current) setWalletsLoading(false); });
    return () => { current = false; };
  }, [authStatus, refreshCount, navigate]);

  useEffect(() => {
    if (authStatus !== "authenticated" || walletsLoading) return;
    let current = true;
    (async () => {
      const results = await Promise.allSettled(wallets.map(async (wallet) => {
        const response = await apiRequest<{ approvals?: Approval[] }>(`/approvals?walletId=${encodeURIComponent(wallet.id)}`);
        return (response.approvals ?? []).map((approval) => ({ ...approval, wallet_id: wallet.id }));
      }));
      if (!current) return;
      const failed = results.find((result) => result.status === "rejected");
      setApprovals(results.flatMap((result) => result.status === "fulfilled" ? result.value : []));
      setApprovalsError(failed ? errorMessage(failed.reason) : "");
    })();
    return () => { current = false; };
  }, [authStatus, wallets, walletsLoading]);

  const signIn = useCallback((nextUser: User, csrfToken?: string) => {
    if (csrfToken) {
      // The auth layer also remembers this; passed through for session continuity.
      void csrfToken;
    }
    setUser(nextUser);
    setAuthError("");
    setAuthStatus("authenticated");
    setRefreshCount((count) => count + 1);
    navigate("/overview", { replace: true });
  }, [navigate]);

  const signOut = useCallback(async () => {
    if (isDemoMode()) {
      stopDemoMode();
      setUser(null);
      setAuthError("");
      setSessionExpiresAt(null);
      setWallets([]);
      setApprovals(null);
      setAuthStatus("unauthenticated");
      navigate("/", { replace: true });
      return;
    }
    try {
      await apiRequest<{ ok: boolean }>("/auth/logout", { method: "POST", body: "{}" });
    } catch {
      // Session may already be gone; clearing local state either way.
    }
    setUser(null);
    setAuthError("");
    setSessionExpiresAt(null);
    setWallets([]);
    setApprovals(null);
    setAuthStatus("unauthenticated");
    navigate("/login", { replace: true });
  }, [navigate]);

  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const demoMode = isDemoMode();

  const value = useMemo<AppDataValue>(() => ({
    authStatus,
    authError,
    demoMode,
    refreshVersion: refreshCount,
    user,
    sessionExpiresAt,
    wallets,
    walletsLoading,
    walletsError,
    approvals,
    approvalsError,
    refresh,
    signIn,
    signOut,
  }), [authStatus, authError, demoMode, refreshCount, user, sessionExpiresAt, wallets, walletsLoading, walletsError, approvals, approvalsError, refresh, signIn, signOut]);

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const value = useContext(AppDataContext);
  if (!value) throw new Error("useAppData must be used within AppDataProvider");
  return value;
}
