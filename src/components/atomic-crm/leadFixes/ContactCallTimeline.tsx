import { useGetList, useRecordContext } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Clock,
  Handshake,
  Mail,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Voicemail,
} from "lucide-react";
import { getSupabaseClient } from "../providers/supabase/supabase";
import type { Contact } from "../types";
import {
  buildTimeline,
  type AttemptStatus,
  type FirstCallCheck,
  type TimelineCall,
  type TimelineRow,
} from "./callTimeline";

/** A lead that came from a form: Meta lead form or website form (quiz, short form). Purchased lists have neither. */
const isFormFilledLead = (
  leadSource?: string | null,
  submittedAt?: string | null,
) => !!leadSource || !!submittedAt;

const STATUS_STYLE: Record<
  AttemptStatus,
  { label: string; dot: string; pill: string; Icon: typeof Check }
> = {
  voicemail: {
    label: "Voicemail left",
    dot: "bg-amber-500 text-white",
    pill: "border-amber-300 bg-amber-100 text-amber-900",
    Icon: Voicemail,
  },
  no_answer: {
    label: "No answer",
    dot: "bg-blue-500 text-white",
    pill: "border-blue-300 bg-blue-100 text-blue-800",
    Icon: PhoneMissed,
  },
  reached: {
    label: "Reached",
    dot: "bg-emerald-600 text-white",
    pill: "border-emerald-300 bg-emerald-100 text-emerald-900",
    Icon: Check,
  },
  invalid: {
    label: "Invalid number",
    dot: "bg-red-600 text-white",
    pill: "border-red-300 bg-red-100 text-red-800",
    Icon: PhoneOff,
  },
  next_steps_confirmed: {
    label: "Next steps confirmed",
    dot: "bg-emerald-600 text-white",
    pill: "border-emerald-300 bg-emerald-100 text-emerald-900",
    Icon: Handshake,
  },
};

const FIRST_CALL_STYLE: Record<FirstCallCheck["tone"], string> = {
  ok: "border-emerald-300 bg-emerald-100 text-emerald-900",
  late: "border-amber-300 bg-amber-100 text-amber-900",
  very_late: "border-red-300 bg-red-100 text-red-800",
};

const Pill = ({
  className,
  children,
}: {
  className: string;
  children: string;
}) => (
  <span
    className={
      "self-start whitespace-nowrap rounded-full border px-2 py-1 text-[11.5px] font-semibold leading-none " +
      className
    }
  >
    {children}
  </span>
);

const Row = ({
  row,
  firstCall,
  last,
}: {
  row: TimelineRow;
  firstCall: FirstCallCheck | null;
  last: boolean;
}) => {
  const done = row.state === "done";
  const st = done ? STATUS_STYLE[row.status!] : null;
  const Icon = st ? st.Icon : Clock;
  const dot = st
    ? st.dot
    : row.isNext
      ? "border-2 border-sky-900 bg-sky-50 text-sky-900 ring-4 ring-sky-200"
      : "border-2 border-slate-300 bg-sky-50 text-slate-500";
  return (
    <li
      className={
        "relative grid grid-cols-[26px_minmax(0,1fr)_auto] gap-x-2.5 " +
        (row.isNext
          ? "-mx-1.5 mb-2 rounded-lg border-[1.5px] border-sky-900 bg-white px-1.5 py-1.5 "
          : last
            ? ""
            : "pb-3.5 ")
      }
      data-testid={"timeline-attempt-" + row.n}
      data-state={done ? row.status : row.isNext ? "next" : "upcoming"}
    >
      {!last && (
        <span
          aria-hidden
          className={
            "absolute w-0.5 " +
            (row.isNext
              ? "left-[18px] top-9 -bottom-3 "
              : "left-3 top-[26px] bottom-0 ") +
            (done ? "bg-amber-300" : "bg-sky-200")
          }
        />
      )}
      <span
        className={
          "relative z-[1] flex size-[26px] items-center justify-center rounded-full " +
          dot
        }
      >
        <Icon className="size-[14px]" strokeWidth={2.4} />
      </span>
      <div className="min-w-0">
        <div className="text-[13.5px] font-semibold leading-[26px] text-sky-950">
          Attempt {row.n}
        </div>
        <div className="-mt-0.5 text-xs text-sky-800">
          {row.dayLabel} · {row.dateLabel}
          {done && row.timeLabel ? (
            <span className="block">{row.timeLabel}</span>
          ) : row.hint ? (
            <span className="block">{row.hint}</span>
          ) : null}
        </div>
        {row.n === 1 && firstCall && (
          <div
            className={
              "mt-1 inline-block rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-snug " +
              FIRST_CALL_STYLE[firstCall.tone]
            }
            data-testid="first-call-check"
          >
            {firstCall.within ? "✓ " : "⚠ "}
            {firstCall.text}
            <br />
            {firstCall.detail}
          </div>
        )}
        {row.isNext && row.nextDueText && (
          <div
            className={
              "mt-1 inline-block rounded-md px-1.5 py-0.5 text-[11.5px] font-bold leading-snug text-white " +
              (row.overdue ? "bg-red-700" : "bg-sky-900")
            }
            data-testid="next-due"
          >
            {row.nextDueText}
          </div>
        )}
      </div>
      {st ? (
        <Pill className={st.pill}>{st.label}</Pill>
      ) : (
        <Pill className="border-slate-300 bg-slate-100 text-slate-600">
          Upcoming
        </Pill>
      )}
    </li>
  );
};

/** Lead page: the call timeline for form-filled leads (replaces the text "Calling rules" box). Built from the lead's logged call results. */
export const ContactCallTimeline = () => {
  const record = useRecordContext<Contact>();
  // The lead page record (contacts_summary) has lead_source and first_seen but not submitted_at (the form-fill time).
  const { data: submittedAt, isPending: submittedPending } = useQuery({
    queryKey: ["contact_submitted_at", record?.id],
    enabled: record?.id != null,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("contacts_app")
        .select("submitted_at")
        .eq("id", record!.id)
        .maybeSingle();
      if (error) throw error;
      return (data?.submitted_at as string | null) ?? null;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const show = isFormFilledLead(record?.lead_source, submittedAt);
  const { data: calls, isPending: callsPending } = useGetList<TimelineCall>(
    "call_results",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "called_at", order: "ASC" },
      filter: { contact_id: record?.id },
    },
    { enabled: !!record?.id && show },
  );

  if (!record || submittedPending || !show || callsPending) return null;
  const formFilledAt = submittedAt ?? record.first_seen;
  if (!formFilledAt) return null;
  const tl = buildTimeline(formFilledAt, calls ?? []);

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-50"
      data-testid="call-timeline"
    >
      <div className="flex items-center gap-1.5 text-[14.5px] font-semibold">
        <PhoneCall className="size-4 shrink-0" />
        Call timeline: leads who filled in a form
      </div>
      <ol className="mt-1 flex flex-col">
        {tl.rows.map((row) => (
          <Row key={row.n} row={row} firstCall={tl.firstCall} last={false} />
        ))}
        <li
          className={
            "relative grid grid-cols-[26px_minmax(0,1fr)] gap-x-2.5 " +
            (tl.emailNext
              ? "-mx-1.5 rounded-lg border-[1.5px] border-sky-900 bg-white px-1.5 py-1.5"
              : "")
          }
          data-testid="timeline-email-step"
        >
          <span className="flex size-[26px] items-center justify-center rounded-full border-2 border-dashed border-slate-300 bg-sky-50 text-slate-500">
            <Mail className="size-[14px]" strokeWidth={2.2} />
          </span>
          <div>
            <div className="text-[13.5px] font-medium leading-[26px] text-slate-600">
              Move to email follow-up
            </div>
            <div className="-mt-0.5 text-xs text-sky-800">
              After attempt 6, stop calling
              {tl.extraCalls > 0
                ? " · " +
                  tl.extraCalls +
                  " more " +
                  (tl.extraCalls === 1 ? "call" : "calls") +
                  " logged"
                : ""}
            </div>
            {tl.emailNext && (
              <div className="mt-1 inline-block rounded-md bg-sky-900 px-1.5 py-0.5 text-[11.5px] font-bold leading-snug text-white">
                Next step: email follow-up
              </div>
            )}
          </div>
        </li>
      </ol>
    </div>
  );
};
