/**
 * Describe a Postgres connection string for logs WITHOUT revealing the password,
 * so a deploy log can show which value the host actually used.
 */
export interface DbUrlDescription {
  ok: boolean; problems: string[];
  user: string | null; host: string | null; port: string | null; database: string | null;
  passwordLength: number; passwordHasSymbols: boolean;
}

export function describeDatabaseUrl(raw: string | undefined): DbUrlDescription {
  const problems: string[] = [];
  const out: DbUrlDescription = { ok: false, problems, user: null, host: null, port: null, database: null, passwordLength: 0, passwordHasSymbols: false };
  if (!raw) { problems.push("DATABASE_URL is empty"); return out; }
  if (raw !== raw.trim()) problems.push("value has leading or trailing spaces/newlines");
  if (/^["']|["']$/.test(raw.trim())) problems.push("value is wrapped in quotes");
  if (/^\s*DATABASE_URL\s*=/.test(raw)) problems.push("value starts with 'DATABASE_URL=' (paste only the string)");
  let u: URL;
  try { u = new URL(raw.trim().replace(/^["']|["']$/g, "")); }
  catch { problems.push("not a valid URL (often caused by @ # / ? in the password)"); return out; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) problems.push(`scheme is ${u.protocol} (expected postgresql:)`);
  const pw = decodeURIComponent(u.password);
  Object.assign(out, {
    user: decodeURIComponent(u.username) || null, host: u.hostname || null, port: u.port || "5432",
    database: u.pathname.replace(/^\//, "") || null, passwordLength: pw.length, passwordHasSymbols: /[^A-Za-z0-9]/.test(pw),
  });
  if (u.hash || /@/.test(u.search) || (out.host && !out.host.includes(".") && out.host !== "localhost")) {
    problems.push("host looks wrong: the password probably contains @ # / ? (use letters and numbers only)");
  }
  if (!pw) problems.push("no password in the string");
  if (/\[|\]|YOUR-PASSWORD/i.test(pw)) problems.push("password still contains the [YOUR-PASSWORD] placeholder or brackets");
  if (/\s/.test(pw)) problems.push("password contains a space");
  if (out.host?.endsWith("pooler.supabase.com") && !out.user?.includes(".")) problems.push("Supabase pooler user must be postgres.<project-id>");
  if (out.host?.startsWith("db.") && out.host.endsWith(".supabase.co")) problems.push("this is Supabase's direct connection; use the Session pooler string");
  if (out.port === "6543") problems.push("port 6543 is the transaction pooler; use the Session pooler (5432)");
  out.ok = problems.length === 0;
  return out;
}

export function formatDbUrlDescription(d: DbUrlDescription): string {
  return `database target: user=${d.user} host=${d.host} port=${d.port} db=${d.database} ` +
    `passwordLength=${d.passwordLength} passwordHasSymbols=${d.passwordHasSymbols}` +
    (d.problems.length ? ` PROBLEMS: ${d.problems.join("; ")}` : " (no format problems found)");
}
