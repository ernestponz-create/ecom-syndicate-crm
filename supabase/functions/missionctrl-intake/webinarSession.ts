const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Optional webinar_session_id from the public site. Invalid values are ignored. */
export function parseWebinarSessionId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!UUID_RE.test(id)) return null;
  return id.toLowerCase();
}
