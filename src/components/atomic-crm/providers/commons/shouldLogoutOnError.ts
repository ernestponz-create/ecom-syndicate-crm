/**
 * Decide whether an HTTP/dataProvider error means the session is gone
 * (react-admin will then call logout).
 *
 * ra-supabase's default checkError logs the user out on every 401 *and* 403.
 * PostgREST 403s are often just a missing privilege or RLS denial (for
 * example PATCH on public.contacts after column grants were tightened),
 * not a dead session. Those must not sign the user out.
 */
export function shouldLogoutOnError(error: unknown): boolean {
  const err = (error ?? {}) as {
    status?: number;
    statusCode?: number;
    code?: string;
    name?: string;
    message?: string;
    body?: { code?: string; message?: string };
  };
  const status = Number(err.status ?? err.statusCode ?? 0);
  const name = err.name ?? "";
  const code = String(err.code ?? err.body?.code ?? "");
  const message = String(err.message ?? err.body?.message ?? "");

  if (status === 401) return true;
  if (name === "AuthSessionMissingError") return true;
  if (status === 400 && name === "AuthSessionMissingError") return true;

  // Privilege / RLS / schema errors from PostgREST are not a lost session.
  if (
    code === "42501" ||
    code.startsWith("PGRST") ||
    /permission denied|row-level security|rls/i.test(message)
  ) {
    return false;
  }

  // A generic 403 (forbidden resource) must not log the user out.
  if (status === 403) return false;

  return false;
}
