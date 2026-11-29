"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useConsole } from "@/components/console/console-context";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

const ALL_SIGNALS = [
  "SIG-EMAIL-DISPOSABLE",
  "SIG-EMAIL-NO-MX",
  "SIG-EMAIL-RANDOM",
  "SIG-EMAIL-ALIAS-REUSE",
  "SIG-PW-COMMON",
  "SIG-IP-ABUSE",
  "SIG-IP-DATACENTER",
  "SIG-IP-GEO-BLOCKED",
  "SIG-VEL-IP-SIGNUP",
  "SIG-VEL-DEVICE-SIGNUP",
  "SIG-VEL-LOGIN-FAIL-IP",
  "SIG-VEL-LOGIN-FAIL-USER",
  "SIG-VEL-STUFFING",
  "SIG-VEL-PAY-FAIL",
  "SIG-VEL-PAY-CARDS",
  "SIG-VEL-PAY-BURST",
  "SIG-LOGIN-NEW-DEVICE",
  "SIG-LOGIN-IMPOSSIBLE-TRAVEL",
  "SIG-PAY-GEO-MISMATCH",
  "SIG-PAY-AMOUNT-SPIKE",
  "SIG-PAY-HIGH-FIRST",
];

export default function SettingsPage() {
  const router = useRouter();
  const { user, org, refreshAuth, toast } = useConsole();
  const [reviewThreshold, setReviewThreshold] = useState(50);
  const [blockThreshold, setBlockThreshold] = useState(80);
  const [blockedCountries, setBlockedCountries] = useState("");
  const [highValueThreshold, setHighValueThreshold] = useState(500);
  const [disabledSignals, setDisabledSignals] = useState<string[]>([]);

  const [members, setMembers] = useState<Array<{ id: string; userId: string; email: string; name: string; role: string }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "analyst" | "viewer">("analyst");
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);

  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  useEffect(() => {
    if (org?.settings) {
      setReviewThreshold(org.settings.reviewThreshold);
      setBlockThreshold(org.settings.blockThreshold);
      setBlockedCountries(org.settings.blockedCountries.join(", "));
      setHighValueThreshold(org.settings.highValueThreshold);
      setDisabledSignals(org.settings.disabledSignals);
    }
    fetch("/api/app/members")
      .then((r) => r.json())
      .then((d) => setMembers(d.members ?? []));
  }, [org]);

  async function saveRiskSettings(e: React.FormEvent) {
    e.preventDefault();
    const countries = blockedCountries
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c.length === 2);

    const res = await fetch("/api/app/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reviewThreshold: Number(reviewThreshold),
        blockThreshold: Number(blockThreshold),
        blockedCountries: countries,
        highValueThreshold: Number(highValueThreshold),
        disabledSignals,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      toast("Risk settings saved");
      await refreshAuth();
    } else {
      toast(data?.error?.message || "Failed to save settings", "error");
    }
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/app/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "invite", email: inviteEmail || undefined, role: inviteRole }),
    });
    const data = await res.json();
    if (res.ok) {
      setGeneratedLink(data.inviteUrl);
      setInviteEmail("");
      toast("Invitation link generated");
    }
  }

  async function generateResetLink(userId: string) {
    const res = await fetch("/api/app/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset_link", userId }),
    });
    const data = await res.json();
    if (res.ok) {
      setGeneratedLink(data.resetUrl);
      toast("30-minute password reset link generated");
    }
  }

  async function setup2FA() {
    const res = await fetch("/api/app/settings/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setup" }),
    });
    const data = await res.json();
    if (res.ok) setTotpSecret(data.secret);
  }

  async function enable2FA() {
    const res = await fetch("/api/app/settings/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enable", code: totpCode }),
    });
    const data = await res.json();
    if (res.ok) {
      setRecoveryCodes(data.recoveryCodes);
      setTotpSecret(null);
      await refreshAuth();
      toast("2FA enabled");
    } else {
      toast(data?.error?.message || "Invalid code", "error");
    }
  }

  async function disable2FA() {
    await fetch("/api/app/settings/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "disable" }),
    });
    await refreshAuth();
    toast("2FA disabled");
  }

  async function deleteOrg() {
    if (!confirm("Permanently delete this organization and all its events?")) return;
    const res = await fetch("/api/app/organizations", { method: "DELETE" });
    if (res.ok) {
      await refreshAuth();
      router.push("/app");
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <h1 className="text-2xl font-bold">Settings</h1>

      {/* Thresholds & Signals */}
      <Card>
        <CardHeader><CardTitle>Risk Thresholds & Geo Blocking</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={saveRiskSettings} className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-medium">Review Threshold</label>
                <Input type="number" min={1} max={99} value={reviewThreshold} onChange={(e) => setReviewThreshold(Number(e.target.value))} />
              </div>
              <div>
                <label className="text-xs font-medium">Block Threshold</label>
                <Input type="number" min={2} max={100} value={blockThreshold} onChange={(e) => setBlockThreshold(Number(e.target.value))} />
              </div>
              <div>
                <label className="text-xs font-medium">High-Value Payment (USD)</label>
                <Input type="number" min={0} value={highValueThreshold} onChange={(e) => setHighValueThreshold(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium">Blocked Countries (comma-separated ISO alpha-2, e.g. KP, IR)</label>
              <Input value={blockedCountries} onChange={(e) => setBlockedCountries(e.target.value)} placeholder="KP, IR, SY" />
            </div>
            <div>
              <label className="text-xs font-medium block mb-2">Active Signals (uncheck to disable)</label>
              <div className="grid sm:grid-cols-3 gap-2 text-xs">
                {ALL_SIGNALS.map((sig) => {
                  const enabled = !disabledSignals.includes(sig);
                  return (
                    <label key={sig} className="flex items-center gap-2 font-mono">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setDisabledSignals((prev) => prev.filter((s) => s !== sig));
                          } else {
                            setDisabledSignals((prev) => [...prev, sig]);
                          }
                        }}
                      />
                      {sig}
                    </label>
                  );
                })}
              </div>
            </div>
            <Button type="submit">Save Risk Settings</Button>
          </form>
        </CardContent>
      </Card>

      {/* Members */}
      <Card>
        <CardHeader><CardTitle>Team Members & Invitations</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {generatedLink && (
            <div className="p-3 rounded bg-blue-50 dark:bg-blue-950/30 text-xs">
              <p className="font-semibold mb-1">Share this one-time link:</p>
              <code className="break-all font-mono">{generatedLink}</code>
            </div>
          )}
          <form onSubmit={createInvite} className="flex flex-wrap gap-2">
            <Input placeholder="Teammate email (optional)" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className="w-64" />
            <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "admin" | "analyst" | "viewer")} className="w-36">
              <option value="admin">Admin</option>
              <option value="analyst">Analyst</option>
              <option value="viewer">Viewer</option>
            </Select>
            <Button type="submit" size="sm">Create Invite Link</Button>
          </form>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            {members.map((m) => (
              <div key={m.id} className="py-2 flex items-center justify-between">
                <div>
                  <span className="font-medium">{m.name}</span>{" "}
                  <span className="text-xs text-slate-500">({m.email})</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs uppercase font-semibold text-slate-500">{m.role}</span>
                  <Button size="sm" variant="outline" onClick={() => void generateResetLink(m.userId)}>
                    Reset Link
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 2FA */}
      <Card>
        <CardHeader><CardTitle>Two-Factor Authentication (TOTP)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {user?.totpEnabled ? (
            <Button variant="outline" onClick={() => void disable2FA()}>Disable 2FA</Button>
          ) : totpSecret ? (
            <div className="space-y-3">
              <p className="text-xs">Add this secret to your authenticator app: <code className="font-mono font-bold">{totpSecret}</code></p>
              <div className="flex gap-2">
                <Input placeholder="Enter 6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} className="w-40" />
                <Button onClick={() => void enable2FA()}>Verify & Enable</Button>
              </div>
            </div>
          ) : (
            <Button onClick={() => void setup2FA()}>Set Up 2FA</Button>
          )}
          {recoveryCodes && (
            <div className="p-3 rounded bg-amber-50 dark:bg-amber-950/30 text-xs">
              <p className="font-semibold mb-1">Save these recovery codes:</p>
              <div className="font-mono">{recoveryCodes.join("  ")}</div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Danger Zone */}
      <Card className="border-red-300 dark:border-red-900">
        <CardHeader><CardTitle className="text-red-600">Danger Zone</CardTitle></CardHeader>
        <CardContent>
          <Button variant="danger" onClick={() => void deleteOrg()}>
            Delete Organization & All Data
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
