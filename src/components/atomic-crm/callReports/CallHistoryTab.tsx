import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  ClipboardCheck,
  FileText,
  Loader2,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  Play,
  StickyNote,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { fmtDuration } from "./callReportsFlag";

export type TimelineRow = {
  at: string;
  kind: "call" | "call_result" | "outcome" | "note" | "status";
  sales_id: number | null;
  who: string | null;
  title: string;
  detail: string | null;
  call_uniqueid: string | null;
  talk_seconds: number | null;
  ring_seconds: number | null;
  playable: boolean;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " ET";

const icon = (r: TimelineRow) => {
  if (r.kind === "call") {
    if (r.title.startsWith("Inbound")) return PhoneIncoming;
    return /answered|voicemail|short/.test(r.title) ? Phone : PhoneMissed;
  }
  if (r.kind === "outcome") return ClipboardCheck;
  if (r.kind === "note") return StickyNote;
  if (r.kind === "status") return ArrowRightLeft;
  return FileText;
};

const tone = (r: TimelineRow) =>
  r.kind === "call" && / answered$/.test(r.title)
    ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-100"
    : r.kind === "outcome"
      ? "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100"
      : "bg-muted text-muted-foreground";

/** Admin-only lead timeline: calls from the phone system, notes, results, outcomes and status changes. */
export const CallHistoryTab = ({ contactId }: { contactId: number }) => {
  const { data, isPending, error } = useQuery({
    queryKey: ["contact_call_timeline", contactId],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc(
        "contact_call_timeline",
        {
          p_contact_id: contactId,
        },
      );
      if (error) throw error;
      return (data ?? []) as TimelineRow[];
    },
  });

  if (isPending)
    return (
      <p className="text-sm text-muted-foreground py-4">
        Loading call history…
      </p>
    );
  if (error)
    return (
      <p className="text-sm text-destructive py-4">
        Could not load the call history: {(error as Error).message}
      </p>
    );
  if (!data?.length)
    return (
      <p className="text-sm text-muted-foreground py-4">
        No calls or notes yet.
      </p>
    );

  const calls = data.filter((r) => r.kind === "call");
  const talk = calls.reduce((s, r) => s + (r.talk_seconds ?? 0), 0);

  return (
    <div data-testid="call-history" className="space-y-3 py-2">
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <Badge variant="outline">{calls.length} calls</Badge>
        <Badge variant="outline">
          {calls.filter((r) => / answered$/.test(r.title)).length} answered
        </Badge>
        <Badge variant="outline">talk {fmtDuration(talk)}</Badge>
        <span>
          Admins only. Recordings stream from the phone system and are kept 90
          days.
        </span>
      </div>
      <ol className="relative border-l pl-4 space-y-3">
        {data.map((r, i) => {
          const Icon = icon(r);
          return (
            <li key={`${r.kind}-${r.at}-${i}`} className="relative">
              <span
                className={`absolute -left-[26px] top-0.5 flex size-5 items-center justify-center rounded-full ${tone(r)}`}
              >
                <Icon className="size-3" />
              </span>
              <div className="flex flex-wrap items-center gap-x-2 text-sm">
                <span className="font-medium">{r.title}</span>
                {r.kind === "call" && (
                  <span className="text-muted-foreground">
                    talk {fmtDuration(r.talk_seconds)} · ring{" "}
                    {fmtDuration(r.ring_seconds)}
                  </span>
                )}
                {r.playable && r.call_uniqueid && (
                  <PlayButton uniqueid={r.call_uniqueid} />
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {fmt(r.at)}
                {r.who ? ` · ${r.who}` : ""}
                {r.detail ? ` · ${r.detail}` : ""}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/** Asks the call-recording function (admin check) for a 5-minute link, then plays it. */
export const PlayButton = ({ uniqueid }: { uniqueid: string }) => {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [msg, setMsg] = useState("");
  const [src, setSrc] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const play = async () => {
    setState("loading");
    const { data, error } = await getSupabaseClient().functions.invoke(
      "call-recording",
      {
        body: { uniqueid },
      },
    );
    if (error || !data?.play_url) {
      let m = "Recording not available";
      try {
        const body = await (error as any)?.context?.json?.();
        if (body?.message) m = body.message;
      } catch {
        /* keep the default */
      }
      setMsg(m);
      setState("error");
      return;
    }
    setSrc(data.play_url);
    setState("ready");
    setTimeout(() => audio.current?.play().catch(() => undefined), 50);
  };

  if (state === "ready" && src)
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <audio
          ref={audio}
          src={src}
          controls
          preload="none"
          className="h-8 max-w-[260px]"
        />
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className="text-xs underline text-muted-foreground"
          data-testid="download-recording"
        >
          Download
        </a>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        onClick={play}
        disabled={state === "loading"}
        data-testid="play-recording"
      >
        {state === "loading" ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <Play className="size-3" />
        )}
        Play
      </Button>
      {state === "error" && (
        <span className="text-xs text-amber-700">{msg}</span>
      )}
    </span>
  );
};
