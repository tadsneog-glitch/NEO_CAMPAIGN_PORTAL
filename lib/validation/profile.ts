import { z } from "zod";

export const JOB_ROLES = {
  employer: "Employer / business owner", hr: "HR professional", labor_attorney: "Labor attorney", executive: "Business executive",
  consultant: "Labor relations consultant", academic: "Researcher / academic", journalist: "Journalist", other: "Other",
} as const;

export const INTERESTS = {
  organizing: "Organizing campaigns", elections: "Representation elections", ulp: "Unfair labor practice cases",
  bargaining: "Collective bargaining", decisions: "NLRB & court decisions", legislation: "Legislation & regulation",
  wage_hour: "Wage & hour", consultant_reporting: "Consultant reporting (LMRDA)",
} as const;

const trimmed = (max: number) => z.string().trim().max(max);
const optional = (max: number) => trimmed(max).transform((v) => v || null);

export const profileSchema = z.object({
  full_name: trimmed(120).min(1, "Enter your name."),
  job_role: z.enum(Object.keys(JOB_ROLES) as [keyof typeof JOB_ROLES, ...(keyof typeof JOB_ROLES)[]], { message: "Choose your role." }),
  independent: z.boolean(),
  organization: optional(160),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a two-letter country code."),
  state: z.string().trim().toUpperCase().transform((v) => v || null).pipe(z.string().regex(/^[A-Z]{2}$/, "Use a two-letter state code.").nullable()),
  interests: z.array(z.enum(Object.keys(INTERESTS) as [keyof typeof INTERESTS, ...(keyof typeof INTERESTS)[]])).min(1, "Choose at least one area of interest."),
  title: optional(120),
  website: optional(300).refine((v) => v === null || /^https:\/\/[^\s<>"]+$/.test(v), "Website must start with https://"),
  bio: optional(1000),
  public_opt_in: z.boolean(),
  messaging_discoverable: z.boolean().default(false),
}).superRefine((v, ctx) => {
  if (!v.independent && !v.organization) ctx.addIssue({ code: "custom", path: ["organization"], message: "Enter your organization, or tick independent / not applicable." });
  if (v.country === "US" && !v.state) ctx.addIssue({ code: "custom", path: ["state"], message: "Choose your state." });
});
export type ProfileInput = z.infer<typeof profileSchema>;

export function profileFromForm(f: FormData) {
  return profileSchema.safeParse({
    full_name: f.get("full_name") ?? "", job_role: f.get("job_role") ?? "", independent: f.get("independent") === "on",
    organization: f.get("organization") ?? "", country: f.get("country") ?? "", state: f.get("state") ?? "",
    interests: f.getAll("interests"), title: f.get("title") ?? "", website: f.get("website") ?? "", bio: f.get("bio") ?? "",
    public_opt_in: f.get("public_opt_in") === "on",
    messaging_discoverable: f.get("messaging_discoverable") === "on",
  });
}

export const passwordSchema = z.string().min(12, "Use at least 12 characters.").max(200);
export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
