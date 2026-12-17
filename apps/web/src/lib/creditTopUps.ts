/** Public prices and the email address shared by the homepage and credit screen. */
export const CONTACT = "danravekeh123@gmail.com";
export const TOP_UPS = [100, 500, 1000] as const;

export function requestCredits(amount: number, account?: { workspace: string; email: string }) {
  const subject = `Add ₱${amount.toLocaleString("en-PH")} of CeCortex credits`;
  const base = `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;
  if (!account) return base;
  const body = `Hi, please add ₱${amount} of credits to my workspace "${account.workspace}" (account ${account.email}).`;
  return `${base}&body=${encodeURIComponent(body)}`;
}
