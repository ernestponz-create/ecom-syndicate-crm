import { useGetList, useRecordContext } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarCheck,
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
  type TimingBubble,
  type TimelineCall,
  type TimelineRow,
} from "./callTimeline";
import { checkBookedLead } from "./bookedLead";
import { useTags } from "../tags/useTags";
import { fmtNextStep, useNextStepStatus } from "./nextStepStatus";
import type { Tag } from "../types";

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

const TIMING_STYLE: Record<TimingBubble["tone"], string> = {
  on_time: "border-emerald-300 bg-emerald-100 text-emerald-900",
  late: "border-red-300 bg-red-100 text-red-800",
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

const Row = ({ row, last }: { row: TimelineRow; last: boolean }) => {
  const done = row.state === "done";
  const notNeeded = !!row.notNeeded;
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
      <div className={"min-w-0" + (notNeeded ? " opacity-50" : "")}>
        <div
          className={
            "text-[13.5px] font-semibold leading-[26px] " +
            (notNeeded ? "text-slate-500" : "text-sky-950")
          }
        >
          Attempt {row.n}
        </div>
        <div className="-mt-0.5 text-xs text-sky-800">
          {row.dayLabel} · {row.dateLabel}
          {done && row.timeLabel ? (
            <span className="block">{row.timeLabel}</span>
          ) : notNeeded ? (
            <span className="block">Not needed, call booked</span>
          ) : row.hint ? (
            <span className="block">{row.hint}</span>
          ) : null}
        </div>
        {row.timing && (
          <div
            className={
              "mt-1 inline-block rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-snug " +
              TIMING_STYLE[row.timing.tone]
            }
            data-testid={"timing-attempt-" + row.n}
            data-tone={row.timing.tone}
          >
            {row.timing.tone === "on_time" ? "✓ " : "⚠ "}
            {row.timing.label}
            {row.timing.detail && (
              <>
                <br />
                {row.timing.detail}
              </>
            )}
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
      ) : notNeeded ? (
        <Pill className="border-slate-200 bg-slate-100 text-slate-500">
          Not needed
        </Pill>
      ) : (
        <Pill className="border-slate-300 bg-slate-100 text-slate-600">
          Upcoming
        </Pill>
      )}
    </li>
  );
};

/** "Tue, Dec 15, 12:30 PM ET" */
const fmtMeeting = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " ET";

/** "Wed, Dec 16, 9:04 AM ET" */
const dayNumberLabelShort = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " ET";

export const UrgentFollowUpFlag = ({ at }: { at: string | null }) => (
  <div
    className="flex items-center gap-1.5 rounded-md border border-red-400 bg-red-100 px-2 py-1 text-xs font-bold text-red-800"
    data-testid="urgent-follow-up"
  >
    <PhoneMissed className="size-3.5 shrink-0" />
    Urgent follow-up{at ? ": next step was " + fmtNextStep(at) : ""}
  </div>
);

/** Lead page: the call timeline (form leads from the form fill, purchased-list leads from the post time; replaces the text "Calling rules" box). Built from the lead's logged call results. */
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
  // Form leads are timed from the form fill; purchased-list leads (no lead source, no form time) from when the lead
  // was posted into the CRM (first_seen). Both get the same 6-attempt cadence (Gavriel approved 2026-12-15).
  const formLead = isFormFilledLead(record?.lead_source, submittedAt);
  const show = true;
  const { data: calls, isPending: callsPending } = useGetList<TimelineCall>(
    "call_results",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "called_at", order: "ASC" },
      filter: { contact_id: record?.id },
    },
    { enabled: !!record?.id && show },
  );

  // Booked check (shared helper): "Booked meeting" tag, a meeting record, or a "Booked" call outcome.
  const bookedEnabled = !!record?.id && show;
  const { data: tags, isPending: tagsPending } = useTags({
    enabled: bookedEnabled,
  });
  const { data: meetings, isPending: meetingsPending } = useGetList<{
    id: number;
    status: string | null;
    start_time: string | null;
    created_at: string | null;
  }>(
    "meetings_app",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "start_time", order: "DESC" },
      filter: { contact_id: record?.id },
    },
    { enabled: bookedEnabled },
  );
  const { data: outcomes, isPending: outcomesPending } = useGetList<{
    id: number;
    outcome: string | null;
    meeting_at: string | null;
    created_at: string | null;
  }>(
    "call_outcomes",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "created_at", order: "DESC" },
      filter: { contact_id: record?.id, outcome: "booked" },
    },
    { enabled: bookedEnabled },
  );

  const { data: nextStepStatus } = useNextStepStatus(record?.id);

  if (
    !record ||
    submittedPending ||
    !show ||
    callsPending ||
    (bookedEnabled && (tagsPending || meetingsPending || outcomesPending))
  )
    return null;
  const formFilledAt = submittedAt ?? record.first_seen;
  if (!formFilledAt) return null;
  const bookedInfo = checkBookedLead({
    tagIds: record.tags,
    tags: (tags ?? []) as Tag[],
    meetings: meetings ?? [],
    outcomes: outcomes ?? [],
  });
  // Invalid number: the lead is out of the call cadence altogether (Gavriel approved 2026-12-15).
  // No attempts are due, overdue or upcoming; clearing the flag or editing the number puts it back.
  if (record.phone_invalid) {
    const logged = (calls ?? []).length;
    return (
      <div
        className="flex flex-col gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
        data-testid="call-timeline"
        data-state="invalid"
      >
        {nextStepStatus?.urgent_follow_up && (
          <UrgentFollowUpFlag at={nextStepStatus.next_step_at} />
        )}
        <div className="flex items-center gap-1.5 text-[14.5px] font-semibold">
          <PhoneOff className="size-4 shrink-0" />
          Call timeline: number invalid
        </div>
        <div className="text-xs" data-testid="timeline-invalid-note">
          This number is flagged invalid, so the lead is out of the call
          cadence. No call attempts are due, overdue or upcoming.
          {logged > 0
            ? " " +
              logged +
              " " +
              (logged === 1 ? "call" : "calls") +
              " logged."
            : ""}
        </div>
        <div className="text-xs text-red-800 dark:text-red-200">
          Clear the invalid flag or edit the phone number to put the lead back
          in the cadence.
        </div>
      </div>
    );
  }
  const tl = buildTimeline(
    formFilledAt,
    calls ?? [],
    new Date(),
    bookedInfo,
    !formLead,
  );
  const nextStep = nextStepStatus;

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-50"
      data-testid="call-timeline"
    >
      {nextStep?.urgent_follow_up && <UrgentFollowUpFlag at={nextStep.next_step_at} />}
      <div className="flex items-center gap-1.5 text-[14.5px] font-semibold">
        <PhoneCall className="size-4 shrink-0" />
        {formLead
          ? "Call timeline: leads who filled in a form"
          : "Call timeline"}
      </div>
      <ol className="mt-1 flex flex-col">
        {tl.rows.map((row) => (
          <Row key={row.n} row={row} last={false} />
        ))}
        {tl.stoppedNextSteps ? (
          <li
            className="relative -mx-1.5 grid grid-cols-[26px_minmax(0,1fr)] gap-x-2.5 rounded-lg border-[1.5px] border-emerald-600 bg-emerald-50 px-1.5 py-1.5"
            data-testid="timeline-next-steps-stopped"
          >
            <span className="flex size-[26px] items-center justify-center rounded-full bg-emerald-600 text-white">
              <Handshake className="size-[14px]" strokeWidth={2.4} />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold leading-[26px] text-emerald-900">
                Cadence stopped: next steps confirmed
              </div>
              <div className="-mt-0.5 text-xs text-emerald-800">
                {tl.nextStepAt
                  ? "Next step " + fmtNextStep(tl.nextStepAt)
                  : "No next step time saved"}
                {" · no more call attempts scheduled"}
              </div>
              {tl.callsAfterStop.length > 0 && (
                <div
                  className="mt-1.5 text-xs text-slate-600"
                  data-testid="timeline-calls-after-stop"
                >
                  <div className="font-medium">
                    Calls after cadence stopped (not counted as attempts)
                  </div>
                  <ul className="mt-0.5 flex flex-col gap-0.5">
                    {tl.callsAfterStop.map((c) => (
                      <li key={String(c.id)}>
                        {dayNumberLabelShort(c.called_at)} ·{" "}
                        {STATUS_STYLE[
                          (c.result in STATUS_STYLE
                            ? c.result
                            : "no_answer") as AttemptStatus
                        ].label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </li>
        ) : tl.booked ? (
          <li
            className="relative -mx-1.5 grid grid-cols-[26px_minmax(0,1fr)] gap-x-2.5 rounded-lg border-[1.5px] border-emerald-600 bg-emerald-50 px-1.5 py-1.5"
            data-testid="timeline-booked-step"
          >
            <span className="flex size-[26px] items-center justify-center rounded-full bg-emerald-600 text-white">
              <CalendarCheck className="size-[14px]" strokeWidth={2.4} />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold leading-[26px] text-emerald-900">
                Call booked
              </div>
              <div className="-mt-0.5 text-xs text-emerald-800">
                {tl.meetingAt
                  ? "Meeting: " + fmtMeeting(tl.meetingAt)
                  : "Meeting booked"}
                {" · no more call attempts needed"}
              </div>
            </div>
          </li>
        ) : (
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
        )}
      </ol>
    </div>
  );
};
