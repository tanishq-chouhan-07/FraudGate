"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Activity,
  CheckSquare,
  ListFilter,
  GitBranch,
  Webhook,
  KeyRound,
  BarChart3,
  FileText,
  Bell,
  Play,
  Settings,
  Shield,
  ShieldCheck,
  LogOut,
  Moon,
  Sun,
} from "lucide-react";
import { ConsoleProvider, useConsole } from "@/components/console/console-context";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

const NAV_ITEMS = [
  { href: "/app", label: "Overview", icon: LayoutDashboard },
  { href: "/app/events", label: "Events", icon: Activity },
  { href: "/app/review", label: "Review Queue", icon: CheckSquare },
  { href: "/app/lists", label: "Allow & Deny Lists", icon: ListFilter },
  { href: "/app/rules", label: "Custom Rules", icon: GitBranch },
  { href: "/app/webhooks", label: "Webhooks", icon: Webhook },
  { href: "/app/api-keys", label: "API Keys", icon: KeyRound },
  { href: "/app/usage", label: "Usage & Plans", icon: BarChart3 },
  { href: "/app/audit-log", label: "Audit Log", icon: FileText },
  { href: "/app/notifications", label: "Notifications", icon: Bell },
  { href: "/app/playground", label: "Playground", icon: Play },
  { href: "/app/settings", label: "Settings", icon: Settings },
];

function ConsoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, org, organizations, env, setEnv, loading, refreshAuth, switchOrg, toast } =
    useConsole();
  const [orgName, setOrgName] = useState("");
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [loading, user, router]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setCreatingOrg(true);
    try {
      const res = await fetch("/api/app/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: orgName }),
      });
      if (res.ok) {
        setOrgName("");
        await refreshAuth();
        toast("Organization created! Next: create a test API key or try the Playground.");
      }
    } finally {
      setCreatingOrg(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading FraudGate Console...
      </div>
    );
  }

  if (!org) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Create your first organization</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-slate-500 mb-4">
              Organizations isolate your API keys, events, rules, and team members.
            </p>
            <form onSubmit={handleCreateOrg} className="space-y-4">
              <Input
                placeholder="Acme Inc."
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                required
                minLength={2}
              />
              <Button type="submit" className="w-full" disabled={creatingOrg}>
                {creatingOrg ? "Creating..." : "Create Organization"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hidden md:flex flex-col">
        <div className="h-14 px-4 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 font-bold">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          <span>FraudGate</span>
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </Link>
            );
          })}
          {user.isPlatformAdmin && (
            <Link
              href="/app/admin"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                pathname.startsWith("/app/admin")
                  ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Shield className="w-4 h-4" />
              Platform Admin
            </Link>
          )}
        </nav>
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          Plan: <span className="font-semibold uppercase">{org.plan}</span> · Role:{" "}
          <span className="capitalize">{org.role}</span>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Select
              value={org.id}
              onChange={(e) => void switchOrg(e.target.value)}
              className="w-48 h-8 text-xs"
              aria-label="Switch organization"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>

            <div
              className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800"
              role="group"
              aria-label="Environment toggle"
            >
              <button
                type="button"
                onClick={() => setEnv("test")}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  env === "test"
                    ? "bg-amber-500 text-white"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                Test
              </button>
              <button
                type="button"
                onClick={() => setEnv("live")}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  env === "live"
                    ? "bg-emerald-600 text-white"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                Live
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Toggle theme"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <span className="text-xs text-slate-600 dark:text-slate-400 hidden sm:inline">
              {user.email}
            </span>
            <Button variant="ghost" size="sm" onClick={handleLogout} aria-label="Log out">
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <ConsoleProvider>
      <ConsoleShell>{children}</ConsoleShell>
    </ConsoleProvider>
  );
}
