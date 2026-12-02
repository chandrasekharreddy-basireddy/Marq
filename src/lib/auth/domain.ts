export interface DomainValidationResult {
  valid: boolean;
  normalizedEmail: string;
  subdomain: string | null;
  schoolCode: string | null;
  error?: string;
}

const DEFAULT_ALLOWED_SUBDOMAINS = [
  "scds",
  "soai",
  "sas",
  "sob",
  "sot",
  "law",
  "media",
  "sahs",
  "sol",
  "som",
];

const SUBDOMAIN_TO_SCHOOL: Record<string, string> = {
  scds: "SCDS",
  soai: "SoAI",
  sas: "SAS",
  sob: "SoB",
  sot: "SoT",
  law: "Law",
  sol: "Law",
  media: "Media",
  som: "Media",
  sahs: "SAHS",
};

// Strict ASCII-only, anchored regex: allows root @saiuniversity.edu.in OR single-level @<sub>.saiuniversity.edu.in
// Blocks lookalikes (evil.saiuniversity.edu.in.attacker.com), nested subdomains, spaces, '+' tags, and Unicode homoglyphs.
const SAIU_EMAIL_REGEX =
  /^([a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?)@(?:([a-z0-9-]+)\.)?saiuniversity\.edu\.in$/;

export function getAllowedSubdomains(): Set<string> {
  const raw = process.env.ALLOWED_EMAIL_SUBDOMAINS;
  if (!raw || !raw.trim()) {
    return new Set(DEFAULT_ALLOWED_SUBDOMAINS);
  }
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function validateSaiUniversityEmail(rawEmail: string): DomainValidationResult {
  if (typeof rawEmail !== "string") {
    return { valid: false, normalizedEmail: "", subdomain: null, schoolCode: null, error: "Email is required." };
  }

  const normalizedEmail = rawEmail.trim().toLowerCase();

  if (normalizedEmail.length === 0 || normalizedEmail.length > 254) {
    return { valid: false, normalizedEmail, subdomain: null, schoolCode: null, error: "Enter a valid Sai University email address." };
  }

  // Reject consecutive dots or non-ASCII characters explicitly
  if (/[^\x20-\x7E]/.test(normalizedEmail) || normalizedEmail.includes("..")) {
    return { valid: false, normalizedEmail, subdomain: null, schoolCode: null, error: "Email contains invalid characters." };
  }

  const match = SAIU_EMAIL_REGEX.exec(normalizedEmail);
  if (!match) {
    return {
      valid: false,
      normalizedEmail,
      subdomain: null,
      schoolCode: null,
      error: "Only @saiuniversity.edu.in and approved @<school>.saiuniversity.edu.in emails are allowed.",
    };
  }

  const subdomain = match[2] ?? null;
  if (subdomain !== null) {
    const allowed = getAllowedSubdomains();
    if (!allowed.has(subdomain)) {
      return {
        valid: false,
        normalizedEmail,
        subdomain,
        schoolCode: null,
        error: `Subdomain '@${subdomain}.saiuniversity.edu.in' is not in the approved Sai University school list.`,
      };
    }
  }

  const schoolCode = subdomain ? (SUBDOMAIN_TO_SCHOOL[subdomain] ?? null) : null;
  return {
    valid: true,
    normalizedEmail,
    subdomain,
    schoolCode,
  };
}
