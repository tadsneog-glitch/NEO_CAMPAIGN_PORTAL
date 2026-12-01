import type { NlrbCase } from "@/lib/domain/types";

type Row = Record<string, unknown>;

export const CHARGE_WORKERS_SOURCE = 'NLRB case search export, "No. of Employees" (workers employed, as stated on the charge)';
/** The charge's "workers employed" figure, for unfair labor practice cases only. */
export function chargeWorkers(c: Row): NlrbCase["chargeWorkersEmployed"] {
  if (c.category !== "ulp") return null;
  const raw = (c.raw_case_search as Record<string, string> | null)?.["No. of Employees"]?.replace(/,/g, "").trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return { value: Number(raw), source: CHARGE_WORKERS_SOURCE, asOf: c.status_as_of ? String(c.status_as_of instanceof Date ? c.status_as_of.toISOString() : c.status_as_of).slice(0, 10) : null };
}
