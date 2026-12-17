import { z } from "zod";

export const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Color must be a 6-digit hex string (e.g. #2563EB).");

export const CustomDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^(?!-)(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/,
    "Custom domain must be a valid hostname (e.g. concierge.example.com).",
  );

export const COMMUNICATION_STYLES = [
  "concise_professional",
  "warm_consultative",
  "direct_executive",
] as const;
export type CommunicationStyle = (typeof COMMUNICATION_STYLES)[number];
export const CommunicationStyleSchema = z.enum(COMMUNICATION_STYLES);

export const VOICE_PROVIDERS = [
  "device_native",
  "elevenlabs",
  "kokoro",
] as const;
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];
export const VoiceProviderSchema = z.enum(VOICE_PROVIDERS);

export const TenantBrandingSchema = z.object({
  tenantId: z.string().uuid(),
  productName: z.string().trim().min(1).max(80),
  logoUrl: z.string().url().nullable(),
  faviconUrl: z.string().url().nullable(),
  primaryColor: HexColorSchema,
  accentColor: HexColorSchema,
  customDomain: CustomDomainSchema.nullable(),
  customDomainVerifiedAt: z.string().datetime().nullable(),
  hidePoweredBy: z.boolean(),
  updatedBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantBranding = z.infer<typeof TenantBrandingSchema>;

/** A brand image address is rendered into pages, so only https is accepted: `javascript:` and `data:` are valid URLs too. */
const HttpsUrlSchema = z
  .string()
  .url()
  .max(2000)
  .refine((value) => value.toLowerCase().startsWith("https://"), { message: "Must be an https address." });

export const UpdateBrandingInputSchema = z.object({
  productName: z.string().trim().min(1).max(80).optional(),
  logoUrl: HttpsUrlSchema.nullable().optional(),
  faviconUrl: HttpsUrlSchema.nullable().optional(),
  primaryColor: HexColorSchema.optional(),
  accentColor: HexColorSchema.optional(),
  customDomain: CustomDomainSchema.nullable().optional(),
  hidePoweredBy: z.boolean().optional(),
});
export type UpdateBrandingInput = z.infer<typeof UpdateBrandingInputSchema>;

export const TenantAssistantSettingsSchema = z.object({
  tenantId: z.string().uuid(),
  assistantName: z.string().trim().min(1).max(60),
  communicationStyle: CommunicationStyleSchema,
  defaultLanguage: z.string().trim().min(2).max(20),
  customInstructions: z.string().max(4000),
  voiceProvider: VoiceProviderSchema,
  voiceId: z.string().trim().min(1).max(120).nullable(),
  speakingRate: z.number().min(0.5).max(2.0),
  requireApprovalForOutbound: z.boolean(),
  updatedBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantAssistantSettings = z.infer<
  typeof TenantAssistantSettingsSchema
>;

export const UpdateAssistantSettingsInputSchema = z.object({
  assistantName: z.string().trim().min(1).max(60).optional(),
  communicationStyle: CommunicationStyleSchema.optional(),
  defaultLanguage: z.string().trim().min(2).max(20).optional(),
  customInstructions: z.string().max(4000).optional(),
  voiceProvider: VoiceProviderSchema.optional(),
  voiceId: z.string().trim().min(1).max(120).nullable().optional(),
  speakingRate: z.number().min(0.5).max(2.0).optional(),
  requireApprovalForOutbound: z.boolean().optional(),
});
export type UpdateAssistantSettingsInput = z.infer<
  typeof UpdateAssistantSettingsInputSchema
>;

export function toBrandingCssVariables(
  branding: Pick<TenantBranding, "primaryColor" | "accentColor">,
): Record<string, string> {
  return {
    "--cecortex-primary": branding.primaryColor,
    "--cecortex-accent": branding.accentColor,
  };
}
