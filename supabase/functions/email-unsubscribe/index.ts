// One-click unsubscribe for the cold-lead email sequence. {{unsubscribe_url}} =
//   https://<project>.supabase.co/functions/v1/email-unsubscribe?t=<enrollment unsubscribe_token>
// GET (link click) and POST (RFC 8058 List-Unsubscribe-Post one-click) both unsubscribe: every email address
// of the lead goes into public.email_unsubscribes, the sequence stops, and a note is added to the lead.
// Plain-text page on purpose (Supabase serves function HTML on the default domain as text/plain).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const page = (status: number, text: string) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "GET" && req.method !== "POST") return page(405, "Method not allowed.");
  const t = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[a-f0-9]{32,64}$/i.test(t)) return page(400, "This unsubscribe link is not valid.");
  try {
    const { data, error } = await db.rpc("esy_cold_seq_unsubscribe", { p_token: t.toLowerCase() });
    if (error) throw error;
    if (!data?.ok) return page(404, "This unsubscribe link is not valid or has expired.");
    return page(200,
      "You're unsubscribed.\n\nYou won't get any more of these emails from The Ecom Syndicate.\n\n" +
      "The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139\n");
  } catch (e) {
    console.error("email-unsubscribe", e);
    return page(500, "Something went wrong. Please reply \"unsubscribe\" to the email instead.");
  }
});
