import { useEffect, useState } from "react";
import { useGetList } from "ra-core";
import { Link } from "react-router";
import { CalendarClock, ExternalLink, UserRound, Video } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  CRM_TIME_ZONE,
  formatMeetingTime,
  groupMeetings,
  isInProgress,
  safeMeetingUrl,
  type Meeting,
} from "./meetingsLogic";

import { tx } from "@/components/atomic-crm/i18n/tx";

const MeetingCard = ({ meeting, now }: { meeting: Meeting; now: number }) => {
  const canceled = meeting.status === "canceled";
  const past =
    !canceled &&
    Date.parse(meeting.end_time ?? meeting.start_time) < now &&
    !isInProgress(meeting, now);
  const live = isInProgress(meeting, now);
  const clientTz = meeting.invitee_timezone || null;
  const clientTime = clientTz
    ? formatMeetingTime(meeting.start_time, clientTz)
    : null;
  const teamTime = formatMeetingTime(meeting.start_time, CRM_TIME_ZONE);
  const url = safeMeetingUrl(meeting.meeting_url);

  return (
    <Card
      data-testid="meeting-card"
      data-status={canceled ? "canceled" : past ? "past" : "upcoming"}
      className={cn(past || canceled ? "opacity-75" : null)}
    >
      <CardContent className="p-4 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <Link
            to={`/contacts/${meeting.contact_id}/show`}
            className="text-base font-semibold hover:underline break-words"
          >
            {meeting.contact_name ||
              tx("Contact #%{0}", { "0": meeting.contact_id })}
          </Link>
          {canceled ? (
            <span className="shrink-0 rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-xs font-medium">
              {tx("Canceled")}
            </span>
          ) : live ? (
            <span className="shrink-0 rounded-full bg-green-100 text-green-800 px-2 py-0.5 text-xs font-medium">
              {tx("Happening now")}
            </span>
          ) : past ? (
            <span className="shrink-0 rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-xs font-medium">
              {tx("Past")}
            </span>
          ) : (
            <span className="shrink-0 rounded-full bg-blue-100 text-blue-800 px-2 py-0.5 text-xs font-medium">
              {tx("Upcoming")}
            </span>
          )}
        </div>

        <div className="flex items-start gap-2 text-sm">
          <CalendarClock className="size-4 mt-0.5 shrink-0 text-muted-foreground" />
          <div className="flex flex-col">
            {clientTime ? (
              <span>
                <span className="font-medium">
                  {clientTime.text} {clientTime.zone}
                </span>{" "}
                <span className="text-muted-foreground">
                  {tx("(client's time)")}
                </span>
              </span>
            ) : null}
            {teamTime ? (
              <span
                className={clientTime ? "text-muted-foreground" : "font-medium"}
              >
                {teamTime.text} {teamTime.zone}
                {tx(" (Israel time)")}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 text-sm">
          <UserRound className="size-4 shrink-0 text-muted-foreground" />
          <span>
            <span className="text-muted-foreground">{tx("Assigned to")} </span>
            <span className="font-medium">
              {meeting.sales_name || tx("Unassigned")}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <Video className="size-4 shrink-0 text-muted-foreground" />
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2 break-all"
            >
              {tx("Open meeting link")}
              <ExternalLink className="size-3.5 shrink-0" />
            </a>
          ) : (
            <span className="text-muted-foreground">
              {tx("No meeting link")}
            </span>
          )}
        </div>
        {url ? (
          <div className="text-xs text-muted-foreground break-all -mt-2 ps-6">
            {url}
          </div>
        ) : null}
        {canceled && meeting.canceled_reason ? (
          <div className="text-xs text-muted-foreground">
            {tx("Reason:")} {meeting.canceled_reason}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};

const Section = ({
  title,
  meetings,
  now,
}: {
  title: string;
  meetings: Meeting[];
  now: number;
}) =>
  meetings.length === 0 ? null : (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {title} ({meetings.length})
      </h2>
      <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
        {meetings.map((m) => (
          <MeetingCard key={m.id} meeting={m} now={now} />
        ))}
      </div>
    </section>
  );

export const MeetingsListContent = () => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const { data, isPending, error } = useGetList<Meeting & { id: number }>(
    "meetings_app",
    {
      pagination: { page: 1, perPage: 1000 },
      sort: { field: "start_time", order: "ASC" },
    },
    { refetchInterval: 60_000 },
  );

  if (isPending) {
    return (
      <p className="text-sm text-muted-foreground">{tx("Loading meetings…")}</p>
    );
  }
  if (error) {
    return (
      <p className="text-sm text-destructive">
        {tx("Could not load meetings. Try the refresh button.")}
      </p>
    );
  }
  const groups = groupMeetings(data ?? [], now);
  const total =
    groups.upcoming.length + groups.past.length + groups.canceled.length;
  if (total === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {tx("No meetings yet. Booked Calendly calls will show up here.")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6" data-testid="meetings-list">
      <Section title={tx("Upcoming")} meetings={groups.upcoming} now={now} />
      <Section title={tx("Past")} meetings={groups.past} now={now} />
      <Section title={tx("Canceled")} meetings={groups.canceled} now={now} />
    </div>
  );
};
