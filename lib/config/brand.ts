/**
 * Single source of truth for company identity.
 *
 * Contact values below were supplied by the owner and have NOT been
 * independently verified. Change them here only; every page reads from
 * this module. No official logo has been provided, so the UI renders an
 * editable text wordmark (see components/Wordmark.tsx).
 */
export const brand = {
  productName: "NEO CAMPAIGN PORTAL",
  brandName: "NEO Consulting Group",
  legalName: "North Eastern Ohio Group LLC",
  contact: {
    email: "info@neoconsultinggroup.org",
    phone: "216-882-4416",
    website: "https://www.neoconsultinggroup.org",
    provenance: "owner-supplied, not independently verified",
  },
  /** Set to a path under /public once an authentic logo is supplied. */
  logoPath: null as string | null,
  colors: {
    navy: "#0B2545",
    blue: "#134074",
    white: "#FFFFFF",
    lightGray: "#F4F5F7",
    crimson: "#8D0801",
  },
  displayTimeZone: "America/New_York",
  educationalNotice:
    "Information on this portal is provided for general educational purposes and is not legal advice. Consult qualified counsel about your specific situation.",
} as const;

export type Brand = typeof brand;
