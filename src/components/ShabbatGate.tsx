import { useEffect, useState, type ReactNode } from "react";

type LockStatus = {
  locked: boolean;
  reopens_at?: string | null;
};

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_KEY = import.meta.env.VITE_SB_PUBLISHABLE_KEY as
  | string
  | undefined;

async function fetchStatus(): Promise<LockStatus | null> {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/crm_lock_status`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_KEY,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (!res.ok) return null;
    return (await res.json()) as LockStatus;
  } catch {
    return null; // fail open in the UI: the database itself still blocks all data
  }
}

/**
 * Shows a "closed for Shabbat" screen instead of the CRM while the server says
 * the CRM is locked. The real lock is enforced in the database (RLS + auth hook);
 * this screen is only the friendly face of it.
 */
export const ShabbatGate = ({ children }: { children: ReactNode }) => {
  const [status, setStatus] = useState<LockStatus | null | undefined>(
    undefined,
  );

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const s = await fetchStatus();
      if (alive) setStatus(s);
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    const onVis = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  if (status === undefined) return null; // first check in flight (a fraction of a second)
  if (!status?.locked) return <>{children}</>;

  const reopens = status.reopens_at
    ? new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jerusalem",
        timeZoneName: "short",
      }).format(new Date(status.reopens_at))
    : null;

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        textAlign: "center",
        fontFamily: "system-ui, sans-serif",
        background: "#0f172a",
        color: "#f8fafc",
      }}
    >
      <div style={{ fontSize: 56, marginBottom: 12 }}>🕯️</div>
      <h1 style={{ fontSize: 28, fontWeight: 700, margin: "0 0 8px" }}>
        The CRM is closed for Shabbat
      </h1>
      <p style={{ fontSize: 18, margin: "0 0 8px", opacity: 0.9 }}>
        Shabbat Shalom! Sign-in and all CRM access are paused.
      </p>
      {reopens && (
        <p style={{ fontSize: 18, margin: 0, opacity: 0.9 }}>
          It reopens after Shabbat ends: <b>{reopens}</b> (Israel time).
        </p>
      )}
      <p style={{ fontSize: 14, marginTop: 24, opacity: 0.6 }}>
        New leads and bookings keep being saved automatically in the meantime.
      </p>
    </div>
  );
};
