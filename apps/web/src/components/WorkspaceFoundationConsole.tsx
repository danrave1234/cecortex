"use client";

import { useMemo, useState, type CSSProperties } from "react";
import {
  evaluateProactiveCallDecision,
  evaluateQuotaStatus,
  resolveEffectivePermissions,
  toBrandingCssVariables,
  type AuditLogEntry,
  type CallMinUrgency,
  type EventUrgency,
  type MonthlyUsageRollup,
  type Tenant,
  type TenantAssistantSettings,
  type TenantBranding,
  type TenantQuota,
  type UserDeliveryPreferences,
} from "@cecortex/domain";
import type { TenantMemberWithProfile } from "@cecortex/db";

export interface WorkspaceSnapshot {
  tenant: Tenant;
  branding: TenantBranding;
  assistant: TenantAssistantSettings;
  members: TenantMemberWithProfile[];
  preferences: UserDeliveryPreferences;
  quota: TenantQuota;
  monthlyUsage: MonthlyUsageRollup;
  auditLogs: AuditLogEntry[];
}

export function WorkspaceFoundationConsole({
  workspaces,
}: {
  workspaces: WorkspaceSnapshot[];
}) {
  const [activeId, setActiveId] = useState<string>(
    workspaces[0]?.tenant.id ?? "",
  );

  const activeWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.tenant.id === activeId) ?? workspaces[0]!,
    [workspaces, activeId],
  );

  const [productName, setProductName] = useState(
    activeWorkspace.branding.productName,
  );
  const [primaryColor, setPrimaryColor] = useState(
    activeWorkspace.branding.primaryColor,
  );
  const [accentColor, setAccentColor] = useState(
    activeWorkspace.branding.accentColor,
  );
  const [proactiveCallsEnabled, setProactiveCallsEnabled] = useState(
    activeWorkspace.preferences.proactiveCallsEnabled,
  );
  const [callMinUrgency, setCallMinUrgency] = useState<CallMinUrgency>(
    activeWorkspace.preferences.callMinUrgency,
  );
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(
    activeWorkspace.preferences.quietHoursEnabled,
  );

  const [simUrgency, setSimUrgency] = useState<EventUrgency>("urgent");
  const [simCategory, setSimCategory] = useState("high_intent_inquiry");
  const [simUtcTime, setSimUtcTime] = useState("2026-12-08T06:30:00.000Z");

  function selectWorkspace(ws: WorkspaceSnapshot) {
    setActiveId(ws.tenant.id);
    setProductName(ws.branding.productName);
    setPrimaryColor(ws.branding.primaryColor);
    setAccentColor(ws.branding.accentColor);
    setProactiveCallsEnabled(ws.preferences.proactiveCallsEnabled);
    setCallMinUrgency(ws.preferences.callMinUrgency);
    setQuietHoursEnabled(ws.preferences.quietHoursEnabled);
  }

  const themeVars = toBrandingCssVariables({
    primaryColor,
    accentColor,
  }) as CSSProperties;

  const callDecision = useMemo(
    () =>
      evaluateProactiveCallDecision(
        {
          category: simCategory,
          urgency: simUrgency,
          occurredAt: simUtcTime,
        },
        {
          ...activeWorkspace.preferences,
          proactiveCallsEnabled,
          callMinUrgency,
          quietHoursEnabled,
        },
      ),
    [
      activeWorkspace.preferences,
      callMinUrgency,
      proactiveCallsEnabled,
      quietHoursEnabled,
      simCategory,
      simUrgency,
      simUtcTime,
    ],
  );

  const quotaEval = useMemo(
    () => evaluateQuotaStatus(activeWorkspace.quota, activeWorkspace.monthlyUsage),
    [activeWorkspace.quota, activeWorkspace.monthlyUsage],
  );

  return (
    <div className="shell" style={themeVars}>
      <header className="topbar">
        <div>
          <div className="row" style={{ marginBottom: 6 }}>
            <strong style={{ fontSize: 20 }}>{productName}</strong>
            <span className="badge badge-accent">
              {activeWorkspace.tenant.tenantType === "independent_agent"
                ? "Independent Agent"
                : "Brokerage"}
            </span>
            <span className="badge">
              Assistant: {activeWorkspace.assistant.assistantName} (
              {activeWorkspace.assistant.voiceProvider})
            </span>
          </div>
          <div style={{ fontSize: 13, opacity: 0.85 }}>
            Workspace: {activeWorkspace.tenant.name} ({activeWorkspace.tenant.slug})
            {" · "}TZ: {activeWorkspace.tenant.defaultTimezone}
          </div>
        </div>

        <div className="row">
          {workspaces.map((ws) => (
            <button
              key={ws.tenant.id}
              type="button"
              className={
                ws.tenant.id === activeWorkspace.tenant.id
                  ? "btn"
                  : "btn btn-secondary"
              }
              onClick={() => selectWorkspace(ws)}
            >
              {ws.tenant.name}
            </button>
          ))}
        </div>
      </header>

      <main className="grid">
        {/* White-Label Branding */}
        <section className="card">
          <h2>White-Label Branding</h2>
          <p className="muted">
            Per-tenant branding applied dynamically via CSS variables.
          </p>
          <label className="field">
            Product Name
            <input
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
            />
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              Primary Hex
              <input
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
              />
            </label>
            <label className="field" style={{ flex: 1 }}>
              Accent Hex
              <input
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
              />
            </label>
          </div>
          <div className="muted" style={{ marginBottom: 0 }}>
            Custom domain:{" "}
            <code>{activeWorkspace.branding.customDomain ?? "none configured"}</code>
          </div>
        </section>

        {/* Proactive Voice Calling Policy Simulator */}
        <section className="card">
          <h2>Proactive Voice Calling Policy</h2>
          <p className="muted">
            Live cloud call-decision check using{" "}
            <code>evaluateProactiveCallDecision</code>.
          </p>
          <div className="row" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 13 }}>
              <input
                type="checkbox"
                checked={proactiveCallsEnabled}
                onChange={(e) => setProactiveCallsEnabled(e.target.checked)}
              />{" "}
              Proactive Calls Enabled
            </label>
            <label style={{ fontSize: 13 }}>
              <input
                type="checkbox"
                checked={quietHoursEnabled}
                onChange={(e) => setQuietHoursEnabled(e.target.checked)}
              />{" "}
              Quiet Hours ({activeWorkspace.preferences.quietHoursStart.slice(0, 5)}–
              {activeWorkspace.preferences.quietHoursEnd.slice(0, 5)})
            </label>
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              Call Min Urgency
              <select
                value={callMinUrgency}
                onChange={(e) =>
                  setCallMinUrgency(e.target.value as CallMinUrgency)
                }
              >
                <option value="urgent">Urgent only</option>
                <option value="important">Important & Urgent</option>
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              Simulated Event
              <select
                value={`${simUrgency}:${simCategory}:${simUtcTime}`}
                onChange={(e) => {
                  const [u, cat, ...rest] = e.target.value.split(":");
                  setSimUrgency(u as EventUrgency);
                  setSimCategory(cat ?? "high_intent_inquiry");
                  setSimUtcTime(rest.join(":"));
                }}
              >
                <option value="urgent:high_intent_inquiry:2026-12-08T06:30:00.000Z">
                  Cash buyer inquiry (06:30 UTC)
                </option>
                <option value="urgent:high_intent_inquiry:2026-12-08T16:00:00.000Z">
                  Late-night inquiry (16:00 UTC)
                </option>
                <option value="important:appointment_change:2026-12-08T06:30:00.000Z">
                  Viewing reschedule (Important)
                </option>
                <option value="digest:routine_comment:2026-12-08T06:30:00.000Z">
                  Routine page comment (Digest)
                </option>
              </select>
            </label>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "var(--surface-muted)",
              border: "1px solid var(--border)",
              fontSize: 13,
            }}
          >
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>
                {callDecision.shouldCall
                  ? "Initiate Mobile Voice Call"
                  : "Suppress Call -> Fallback"}
              </strong>
              <span
                className={`badge ${
                  callDecision.shouldCall ? "pill-call" : "pill-warn"
                }`}
              >
                {callDecision.reason}
              </span>
            </div>
            <div className="muted" style={{ marginTop: 6, marginBottom: 0 }}>
              Local time ({activeWorkspace.preferences.timezone}):{" "}
              <strong>{callDecision.evaluatedLocalTime}</strong> · Fallback:{" "}
              <code>{callDecision.fallbackChannel}</code>
            </div>
          </div>
        </section>

        {/* Team Members & RBAC */}
        <section className="card">
          <h2>Team Members & RBAC</h2>
          <p className="muted">
            {activeWorkspace.tenant.tenantType === "independent_agent"
              ? "Single-member workspace (DB trigger enforces upgrade to Brokerage before inviting teammates)."
              : "Role-based access enforced in both API domain logic and PostgreSQL RLS."}
          </p>
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Permissions</th>
              </tr>
            </thead>
            <tbody>
              {activeWorkspace.members.map((member) => {
                const perms = resolveEffectivePermissions(
                  member.role,
                  member.grantedPermissions,
                  member.revokedPermissions,
                );
                return (
                  <tr key={member.id}>
                    <td>
                      <div>{member.profile.fullName || member.profile.email}</div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {member.profile.email}
                      </div>
                    </td>
                    <td>
                      <span className="badge pill-ok">{member.role}</span>
                    </td>
                    <td>{perms.length} granted</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* Usage Accounting & Quotas */}
        <section className="card">
          <h2>Usage Accounting & Quotas ({quotaEval.billingMonth})</h2>
          <p className="muted">
            Plan: <strong>{activeWorkspace.quota.planTier}</strong> · Status:{" "}
            <strong>{quotaEval.overallStatus.toUpperCase()}</strong>
          </p>

          <div style={{ marginBottom: 14 }}>
            <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
              <span>AI Model Tokens</span>
              <span>
                {quotaEval.metrics.aiTokens.used.toLocaleString()} /{" "}
                {quotaEval.metrics.aiTokens.limit.toLocaleString()} (
                {quotaEval.metrics.aiTokens.utilizationPercent}%)
              </span>
            </div>
            <div className="meter">
              <div
                className="meter-fill"
                style={{
                  width: `${Math.min(quotaEval.metrics.aiTokens.utilizationPercent, 100)}%`,
                }}
              />
            </div>
          </div>

          <div style={{ marginBottom: 14 }}>
            <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
              <span>Proactive Voice Call Minutes</span>
              <span>
                {Math.round(quotaEval.metrics.voiceCallSeconds.used / 60)}m /{" "}
                {Math.round(quotaEval.metrics.voiceCallSeconds.limit / 60)}m (
                {quotaEval.metrics.voiceCallSeconds.utilizationPercent}%)
              </span>
            </div>
            <div className="meter">
              <div
                className="meter-fill"
                style={{
                  width: `${Math.min(quotaEval.metrics.voiceCallSeconds.utilizationPercent, 100)}%`,
                }}
              />
            </div>
          </div>

          <div style={{ fontSize: 13 }}>
            Estimated Monthly Spend:{" "}
            <strong>
              ${(quotaEval.metrics.budgetUsdMicros.used / 1_000_000).toFixed(2)}
            </strong>{" "}
            / ${(quotaEval.metrics.budgetUsdMicros.limit / 1_000_000).toFixed(2)}
          </div>
        </section>

        {/* Immutable Audit Trail */}
        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>Immutable Audit Log</h2>
          <p className="muted">
            Append-only tenant audit trail capturing UI and voice-call approved actions.
          </p>
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>Actor</th>
                <th>Channel</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {activeWorkspace.auditLogs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <code>{log.action}</code>
                  </td>
                  <td>{log.actorType}</td>
                  <td>
                    <span
                      className={`badge ${
                        log.approvalChannel === "voice_call"
                          ? "pill-call"
                          : "pill-ok"
                      }`}
                    >
                      {log.approvalChannel ?? "system"}
                    </span>
                  </td>
                  <td>{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
}
