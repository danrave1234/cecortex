import type { Metadata } from "next";
import { DEFAULT_CREDIT_RULES } from "@cecortex/domain";
import { siteUrl } from "./siteUrl";

export const starterCredits = DEFAULT_CREDIT_RULES.starterCredits;
const page = (label: string, title: string, description: string) => ({
  label,
  title: title + " | CeCortex",
  description,
});

// Only these exact paths are published. Campaign parameters never become part of a page's identity.
export const launchPages = {
  "ai-business-assistant": page(
    "Business assistant",
    "Cece, an AI assistant for small businesses",
    "Set up your first workspace, give Cece a business rule and use it to draft a customer reply you can check before sending.",
  ),
  "ai-assistant-philippines": page(
    "Cece in the Philippines",
    "AI business assistant in the Philippines",
    "Try a Taglish pickup question, check names and peso amounts, and learn how prepaid CeCortex credits work in the Philippines.",
  ),
  "for-online-sellers": page(
    "Online sellers",
    "Return policy replies for online sellers",
    "Save the terms of a sale, check a return window and draft a reply for a buyer without promising a refund.",
  ),
  "for-freelancers": page(
    "Freelancers",
    "Project notes and scope checks for freelancers",
    "Use Cece to separate agreed work from extra revisions, then draft a follow-up that asks for approval before you quote a change.",
  ),
  "for-salons": page(
    "Salons",
    "Client preferences for salon appointments",
    "Recall a returning client’s preferred day and stylist. Walk through a salon reply that leaves the appointment open until you confirm it.",
  ),
  "for-catering": page(
    "Catering teams",
    "Catering inquiries and quote preparation",
    "Turn an event inquiry into a list of missing details and a supplier draft. Check the guest count, stock and proposed discounts before quoting.",
  ),
  "voice-assistant": page(
    "Voice and typing",
    "Talk to Cece or type a question",
    "Choose browser or cloud listening, control spoken replies and try a short voice prompt. See which parts of a conversation can use credits.",
  ),
  "customer-memory": page(
    "Customer memory",
    "Remember and correct customer preferences",
    "Learn how to save a useful client detail, recall it by name and remove an old preference before drafting a follow-up.",
  ),
  pricing: page(
    "Pricing",
    "Prepaid credits and pricing in pesos",
    "Start with " +
      starterCredits +
      " free credits. Each credit covers ₱1 of usage. Compare listening, voice and AI reply costs and request a top-up by email.",
  ),
  guides: page(
    "Guides",
    "Practical guides to using Cece",
    "Follow three short guides to record a policy, check a changed customer preference and prepare a reply for review.",
  ),
};
export type LaunchSlug = keyof typeof launchPages;
export const launchSlugs = Object.keys(launchPages) as LaunchSlug[];
export function isLaunchSlug(value: string): value is LaunchSlug {
  return Object.hasOwn(launchPages, value);
}
const publicPages = {
  "": page(
    "Home",
    "Cece, your AI business voice assistant",
    "Talk or type to Cece to recall customer preferences, check business policies and draft replies. Try two examples or start with " +
      starterCredits +
      " free credits.",
  ),
  ...launchPages,
  download: page("Get the app", "Get Cece on your phone", "Find the Android app or open CeCortex in a mobile browser."),
  privacy: page(
    "Privacy",
    "Privacy policy",
    "Read how CeCortex handles workspace data, voice input, connected accounts and requests to delete information.",
  ),
  terms: page(
    "Terms",
    "Terms of service",
    "Review the terms for using CeCortex, including account responsibilities, prepaid credits and connected services.",
  ),
  "data-deletion": page(
    "Data deletion",
    "Delete your data",
    "Find out how to request deletion of your CeCortex account and associated data by email.",
  ),
};
export type PublicSlug = keyof typeof publicPages;
export const publicSlugs = Object.keys(publicPages) as PublicSlug[];
export function publicUrl(slug: PublicSlug) {
  return new URL("/" + slug, siteUrl()).href;
}
export const sharePath = "/brand/cece-share.png";
const imageAlt = "Meet Cece, your business voice assistant from CeCortex.";
export function publicMetadata(slug: PublicSlug): Metadata {
  const { title, description } = publicPages[slug];
  const url = publicUrl(slug);
  const image = new URL(sharePath, url).href;
  return {
    title,
    description,
    alternates: { canonical: url },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      siteName: "CeCortex",
      title,
      description,
      url,
      images: [{ url: image, type: "image/png", width: 1200, height: 630, alt: imageAlt }],
    },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image, alt: imageAlt }] },
  };
}

export function publicSchema(slug: PublicSlug) {
  const { title, description } = publicPages[slug];
  const website = { "@type": "WebSite", name: "CeCortex", url: publicUrl("") };
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    url: publicUrl(slug),
    description,
    isPartOf: website,
    ...(slug === ""
      ? {
          mainEntity: {
            "@type": "WebApplication",
            name: "Cece",
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            url: publicUrl(""),
            image: new URL(sharePath, publicUrl("")).href,
          },
        }
      : {}),
  };
}
