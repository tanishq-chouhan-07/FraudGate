"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  plan: "free" | "pro";
  role: string;
  settings?: {
    reviewThreshold: number;
    blockThreshold: number;
    blockedCountries: string[];
    highValueThreshold: number;
    highValueCurrency: string;
    disabledSignals: string[];
  };
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  totpEnabled: boolean;
}

interface ConsoleContextValue {
  user: UserSummary | null;
  org: OrgSummary | null;
  organizations: OrgSummary[];
  env: "test" | "live";
  setEnv: (env: "test" | "live") => void;
  loading: boolean;
  refreshAuth: () => Promise<void>;
  switchOrg: (orgId: string) => Promise<void>;
  toast: (msg: string, type?: "info" | "error") => void;
}

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function ConsoleProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(null);
  const [org, setOrg] = useState<OrgSummary | null>(null);
  const [organizations, setOrganizations] = useState<OrgSummary[]>([]);
  const [env, setEnv] = useState<"test" | "live">("test");
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<Array<{ id: number; msg: string; type: "info" | "error" }>>(
    [],
  );

  const toast = useCallback((msg: string, type: "info" | "error" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, msg, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        setOrg(data.org);
        setOrganizations(data.organizations ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const switchOrg = useCallback(
    async (orgId: string) => {
      const res = await fetch("/api/app/organizations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId }),
      });
      if (res.ok) {
        await refreshAuth();
      }
    },
    [refreshAuth],
  );

  return (
    <ConsoleContext.Provider
      value={{ user, org, organizations, env, setEnv, loading, refreshAuth, switchOrg, toast }}
    >
      {children}
      <div className="fixed bottom-4 right-4 z-50 space-y-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-2.5 rounded-md shadow-lg text-sm font-medium ${
              t.type === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
            }`}
          >
            {t.msg}
          </div>
        ))}
      </div>
    </ConsoleContext.Provider>
  );
}

export function useConsole() {
  const ctx = useContext(ConsoleContext);
  if (!ctx) throw new Error("useConsole must be used inside ConsoleProvider");
  return ctx;
}
