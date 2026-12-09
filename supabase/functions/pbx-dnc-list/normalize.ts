// Phone normalisation for the PBX do-not-call list (spec: plans/dnc-pbx-block-james-spec.md, section 1d).
// Canonical key = E.164 with the plus sign, e.g. +17404042554.
// Keep in sync with the SQL version in the spec (both were checked against the live data).

export type DncRow = { id: number; status: string; phone_jsonb: unknown };

type PhoneEntry = { number?: unknown } | null;

/** All raw numbers in a contacts.phone_jsonb value (every array element). */
export function phoneNumbers(phoneJsonb: unknown): string[] {
  if (!Array.isArray(phoneJsonb)) return [];
  return (phoneJsonb as PhoneEntry[])
    .map((e) =>
      e && typeof e === "object" ? (e as { number?: unknown }).number : null,
    )
    .filter((n): n is string => typeof n === "string" && n.trim() !== "");
}

/** Normalise a stored or dialled number to E.164 (+...), or null if it can't be keyed. */
export function toE164(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  s = s.replace(/^p:\s*/i, ""); // CRM artefact: literal "p:" prefix on some numbers
  s = s.replace(/^\*(67|82)/, ""); // caller-ID prefixes
  const hadPlus = s.startsWith("+");
  let d = s.replace(/\D/g, "");
  let intl = hadPlus;
  if (d.startsWith("011")) {
    d = d.slice(3);
    intl = true;
  } else if (d.startsWith("00")) {
    d = d.slice(2);
    intl = true;
  }
  if (!intl && d.length === 10 && /^[2-9]/.test(d)) return "+1" + d;
  if (!intl && d.length === 11 && /^1[2-9]/.test(d)) return "+" + d;
  if (intl && d.length >= 8 && d.length <= 15) return "+" + d;
  return null;
}

export type DncEntry = {
  contact_id: number;
  e164: string | null;
  status: "dnc";
};

export function buildList(rows: DncRow[]): DncEntry[] {
  const out: DncEntry[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.status !== "dnc") continue;
    const keys = phoneNumbers(r.phone_jsonb).map(toE164);
    const usable = keys.filter((k): k is string => !!k);
    if (usable.length === 0) {
      out.push({ contact_id: r.id, e164: null, status: "dnc" });
      continue;
    }
    for (const k of usable) {
      const dedupe = `${r.id}|${k}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push({ contact_id: r.id, e164: k, status: "dnc" });
    }
  }
  return out.sort((a, b) => a.contact_id - b.contact_id);
}
