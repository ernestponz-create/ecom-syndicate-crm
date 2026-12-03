// Maps one FreePBX CDR row to public.pbx_calls (no audio). Used by cdr-ingest.
// Inbound extension comes from answered_ext (James, 3 Dec 2026); outbound is unchanged.

export type Row = Record<string, string | undefined>;

export const phoneKey = (p?: string | null): string | null => {
  const d = (p ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 11 && d.startsWith("1")) return d.slice(1);
  return d;
};

const extFromChannel = (ch?: string) =>
  /^(?:PJSIP|SIP)\/(\d{3,4})-/.exec(ch ?? "")?.[1] ?? null;

// The PBX writes calldate in Asia/Jerusalem since 29 Nov; the uniqueid starts with the
// Unix epoch of the call, which is exact whatever the PBX time zone is.
const startedAt = (r: Row): string | null => {
  const epoch = Number((r.uniqueid ?? "").split(".")[0]);
  if (Number.isFinite(epoch) && epoch > 1.6e9)
    return new Date(epoch * 1000).toISOString();
  return null;
};

export const toPbxCall = (r: Row) => {
  const uniqueid = (r.uniqueid ?? "").trim();
  const started = startedAt(r);
  if (!uniqueid || !started) return null;
  const srcExt = extFromChannel(r.channel);
  const dstDigits = (r.dst ?? "").replace(/\D/g, "");
  let direction: "outbound" | "inbound" | "internal" = "internal";
  if (
    srcExt &&
    dstDigits.length >= 10 &&
    /telnyx|trunk/i.test(r.dstchannel ?? "")
  ) {
    direction = "outbound";
  } else if (srcExt && dstDigits.length >= 10) {
    direction = "outbound";
  } else if (!srcExt && (r.did || /from-(trunk|pstn)/.test(r.dcontext ?? ""))) {
    direction = "inbound";
  }
  // Inbound: James stamps answered_ext (the extension that actually picked up) on every
  // leg of the call. Ignore anything that is not a 3–4 digit extension. Outbound is unchanged.
  const answered = (r.answered_ext ?? "").trim();
  const extension =
    direction === "inbound"
      ? /^\d{3,4}$/.test(answered)
        ? answered
        : null
      : (srcExt ?? (r.cnum || null));
  const linkedid = (r.linkedid ?? "").trim() || null;
  return {
    cdr_key: `${uniqueid}/${r.dstchannel ?? ""}/${r.lastapp ?? ""}`,
    uniqueid,
    started_at: started,
    extension,
    direction,
    src: r.src || null,
    dst: r.dst || null,
    dst_key: direction === "inbound" ? phoneKey(r.src) : phoneKey(r.dst),
    disposition: r.disposition || null,
    duration: Number.isFinite(Number(r.duration)) ? Number(r.duration) : null,
    billsec: Number.isFinite(Number(r.billsec)) ? Number(r.billsec) : null,
    did: r.did || null,
    linkedid,
  };
};
