import { describe, expect, it } from "vitest";
import {
  ALLOWED_AI_MODELS,
  isAllowedAiModel,
  resolveAllowedAiModel,
  UpdateAiRoutingSettingsInputSchema,
  UpdateBrandingInputSchema,
  validatePermissionDelegation,
} from "../src/index.js";

describe("AI model allowlist", () => {
  it("ties each model to its provider", () => {
    expect(isAllowedAiModel("openai", "gpt-5.4-mini")).toBe(true);
    expect(isAllowedAiModel("cloudflare_workers_ai", "gpt-5.4-mini")).toBe(false);
    expect(isAllowedAiModel("openai", "@cf/meta/llama-3.1-8b-instruct")).toBe(false);
    expect(isAllowedAiModel("openai", "")).toBe(false);
  });

  it("falls back when a stored model is missing or not allowed", () => {
    expect(resolveAllowedAiModel("openai", "gpt-4.1", "gpt-5.4-mini")).toBe("gpt-4.1");
    expect(resolveAllowedAiModel("openai", "gpt-5.5-pro", "gpt-5.4-mini")).toBe("gpt-5.4-mini");
    expect(resolveAllowedAiModel("openai", null, "gpt-5.4-mini")).toBe("gpt-5.4-mini");
    expect(resolveAllowedAiModel("openai", undefined, "gpt-5.4-mini")).toBe("gpt-5.4-mini");
  });

  it("rejects free-text model names in a settings update", () => {
    expect(UpdateAiRoutingSettingsInputSchema.safeParse({ mainModel: "anything-goes" }).success).toBe(false);
    expect(UpdateAiRoutingSettingsInputSchema.safeParse({ mainModel: ALLOWED_AI_MODELS.openai[0] }).success).toBe(true);
  });
});

describe("brand image addresses", () => {
  it("accepts https only", () => {
    expect(UpdateBrandingInputSchema.safeParse({ logoUrl: "https://cdn.example.com/logo.png" }).success).toBe(true);
    expect(UpdateBrandingInputSchema.safeParse({ logoUrl: null }).success).toBe(true);
    for (const logoUrl of ["javascript:alert(1)", "data:image/svg+xml,<svg onload=alert(1)>", "http://example.com/a.png"]) {
      expect(UpdateBrandingInputSchema.safeParse({ logoUrl }).success).toBe(false);
      expect(UpdateBrandingInputSchema.safeParse({ faviconUrl: logoUrl }).success).toBe(false);
    }
  });
});

describe("lifting a revoked permission", () => {
  const base = {
    actorUserId: "actor",
    targetUserId: "target",
    actorMembership: { role: "manager" as const, status: "active" as const, grantedPermissions: ["members:manage" as const] },
  };

  it("is refused when the actor does not hold that permission", () => {
    const result = validatePermissionDelegation({
      ...base,
      revokedPermissions: [],
      targetCurrentRevokedPermissions: ["branding:manage"],
    });
    expect(result.allowed).toBe(false);
  });

  it("is allowed when the actor holds it, or when the revocation is kept", () => {
    expect(
      validatePermissionDelegation({
        ...base,
        revokedPermissions: [],
        targetCurrentRevokedPermissions: ["leads:write"],
      }).allowed,
    ).toBe(true);
    expect(
      validatePermissionDelegation({
        ...base,
        revokedPermissions: ["branding:manage"],
        targetCurrentRevokedPermissions: ["branding:manage"],
      }).allowed,
    ).toBe(true);
  });
});
