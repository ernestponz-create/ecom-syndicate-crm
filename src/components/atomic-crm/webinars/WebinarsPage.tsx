import { useMemo, useState } from "react";
import { useGetIdentity, useNotify } from "ra-core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Pencil, Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MobileContent } from "../layout/MobileContent";
import MobileHeader from "../layout/MobileHeader";
import { useIsMobile } from "@/hooks/use-mobile";
import { tx, formatDateTime } from "@/components/atomic-crm/i18n/tx";
import {
  cancelSession,
  liveRegistrationCount,
  loadRegistrations,
  loadSessions,
  saveSession,
  sortSessions,
  type WebinarRegistration,
  type WebinarSession,
} from "./webinarData";
import {
  listTimeZones,
  readLastTimezone,
  rememberTimezone,
  utcIsoToZonedInputs,
  zonedLocalToUtcIso,
} from "./zonedTime";

const KEYS = {
  sessions: ["missionctrl-webinar-sessions"],
  registrations: ["missionctrl-webinar-registrations"],
};

type Draft = {
  id?: string;
  date: string;
  time: string;
  timezone: string;
  duration_minutes: number;
};

const blankDraft = (): Draft => ({
  date: "",
  time: "19:00",
  timezone: readLastTimezone(),
  duration_minutes: 60,
});

function formatSessionWhen(session: WebinarSession) {
  return formatDateTime(new Date(session.starts_at), {
    timeZone: session.timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function SessionTable({
  title,
  sessions,
  registrations,
  admin,
  onEdit,
  onCancel,
  onShowRegistrants,
}: {
  title: string;
  sessions: WebinarSession[];
  registrations: WebinarRegistration[];
  admin: boolean;
  onEdit: (session: WebinarSession) => void;
  onCancel: (session: WebinarSession) => void;
  onShowRegistrants: (session: WebinarSession) => void;
}) {
  const isMobile = useIsMobile();
  if (sessions.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {tx("No sessions in this list.")}
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {isMobile ? (
          <div className="flex flex-col gap-3">
            {sessions.map((session) => {
              const count = liveRegistrationCount(registrations, session.id);
              const cancelled = !!session.cancelled_at;
              return (
                <div
                  key={session.id}
                  className="rounded-lg border p-3 flex flex-col gap-2"
                >
                  <div className="font-medium">
                    {formatSessionWhen(session)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {session.timezone} ·{" "}
                    {tx("%{0} min", { 0: session.duration_minutes })}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {cancelled ? (
                      <Badge variant="secondary">{tx("Cancelled")}</Badge>
                    ) : new Date(session.starts_at).getTime() < Date.now() ? (
                      <Badge variant="outline">{tx("Past")}</Badge>
                    ) : (
                      <Badge>{tx("Upcoming")}</Badge>
                    )}
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => onShowRegistrants(session)}
                    >
                      {count === 1
                        ? tx("1 registration")
                        : tx("%{0} registrations", { 0: count })}
                    </Button>
                  </div>
                  {admin && !cancelled && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onEdit(session)}
                      >
                        <Pencil className="size-4" />
                        {tx("Edit")}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onCancel(session)}
                      >
                        {tx("Cancel session")}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("When")}</TableHead>
                <TableHead>{tx("Length")}</TableHead>
                <TableHead>{tx("Registrations")}</TableHead>
                <TableHead>{tx("Status")}</TableHead>
                {admin && (
                  <TableHead className="text-end">{tx("Actions")}</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => {
                const count = liveRegistrationCount(registrations, session.id);
                const cancelled = !!session.cancelled_at;
                return (
                  <TableRow key={session.id}>
                    <TableCell>
                      <div className="font-medium">
                        {formatSessionWhen(session)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {session.timezone}
                      </div>
                    </TableCell>
                    <TableCell>
                      {tx("%{0} min", { 0: session.duration_minutes })}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="link"
                        className="h-auto p-0"
                        onClick={() => onShowRegistrants(session)}
                      >
                        {count === 1
                          ? tx("1 registration")
                          : tx("%{0} registrations", { 0: count })}
                      </Button>
                    </TableCell>
                    <TableCell>
                      {cancelled ? (
                        <Badge variant="secondary">{tx("Cancelled")}</Badge>
                      ) : new Date(session.starts_at).getTime() < Date.now() ? (
                        <Badge variant="outline">{tx("Past")}</Badge>
                      ) : (
                        <Badge>{tx("Upcoming")}</Badge>
                      )}
                    </TableCell>
                    {admin && (
                      <TableCell className="text-end">
                        <div className="flex justify-end gap-2">
                          {!cancelled && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onEdit(session)}
                            >
                              <Pencil className="size-4" />
                              {tx("Edit")}
                            </Button>
                          )}
                          {!cancelled && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onCancel(session)}
                            >
                              {tx("Cancel session")}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export const WebinarsPage = ({
  hideHeading = false,
}: {
  hideHeading?: boolean;
}) => {
  const { identity } = useGetIdentity();
  const admin = !!identity?.administrator;
  const notify = useNotify();
  const qc = useQueryClient();
  const zones = useMemo(() => listTimeZones(), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewing, setViewing] = useState<WebinarSession | null>(null);

  const sessionsQuery = useQuery({
    queryKey: KEYS.sessions,
    queryFn: loadSessions,
  });
  const registrationsQuery = useQuery({
    queryKey: KEYS.registrations,
    queryFn: loadRegistrations,
  });

  const reload = () => {
    qc.invalidateQueries({ queryKey: KEYS.sessions });
    qc.invalidateQueries({ queryKey: KEYS.registrations });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) return;
      if (!draft.date || !draft.time) {
        throw new Error(tx("Date and start time are required"));
      }
      const duration = Number(draft.duration_minutes);
      if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
        throw new Error(tx("Length must be between 1 and 1440 minutes"));
      }
      const starts_at = zonedLocalToUtcIso(
        draft.date,
        draft.time,
        draft.timezone,
      );
      rememberTimezone(draft.timezone);
      await saveSession(
        {
          id: draft.id,
          starts_at,
          timezone: draft.timezone,
          duration_minutes: duration,
        },
        admin,
      );
    },
    onSuccess: () => {
      notify(draft?.id ? tx("Session saved") : tx("Session added"), {
        type: "success",
      });
      setDraft(null);
      reload();
    },
    onError: (error: Error) => notify(error.message, { type: "error" }),
  });

  const cancel = useMutation({
    mutationFn: (session: WebinarSession) => cancelSession(session.id, admin),
    onSuccess: () => {
      notify(tx("Session cancelled"), { type: "success" });
      reload();
    },
    onError: (error: Error) => notify(error.message, { type: "error" }),
  });

  const sessions = sessionsQuery.data ?? [];
  const registrations = registrationsQuery.data ?? [];
  const { upcoming, past } = sortSessions(sessions);
  const viewingRegs = viewing
    ? registrations.filter((r) => r.session_id === viewing.id && !r.is_test)
    : [];

  const body = (
    <div className="flex flex-col gap-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!hideHeading && (
            <h1 className="text-2xl font-semibold">{tx("Webinars")}</h1>
          )}
          <p className="text-sm text-muted-foreground">
            {tx(
              "MissionCtrl webinar dates shown on the public registration page.",
            )}
          </p>
        </div>
        {admin && (
          <Button onClick={() => setDraft(blankDraft())}>
            <Plus className="size-4" />
            {tx("Add session")}
          </Button>
        )}
      </div>
      {sessionsQuery.error && (
        <p className="text-sm text-destructive">
          {(sessionsQuery.error as Error).message}
        </p>
      )}
      <SessionTable
        title={tx("Upcoming")}
        sessions={upcoming}
        registrations={registrations}
        admin={admin}
        onEdit={(session) => {
          const local = utcIsoToZonedInputs(
            session.starts_at,
            session.timezone,
          );
          setDraft({
            id: session.id,
            date: local.date,
            time: local.time,
            timezone: session.timezone,
            duration_minutes: session.duration_minutes,
          });
        }}
        onCancel={(session) => cancel.mutate(session)}
        onShowRegistrants={setViewing}
      />
      <SessionTable
        title={tx("Past")}
        sessions={past}
        registrations={registrations}
        admin={admin}
        onEdit={(session) => {
          const local = utcIsoToZonedInputs(
            session.starts_at,
            session.timezone,
          );
          setDraft({
            id: session.id,
            date: local.date,
            time: local.time,
            timezone: session.timezone,
            duration_minutes: session.duration_minutes,
          });
        }}
        onCancel={(session) => cancel.mutate(session)}
        onShowRegistrants={setViewing}
      />

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? tx("Edit session") : tx("Add session")}
            </DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="grid gap-3">
              <div className="grid gap-1">
                <Label htmlFor="webinar-date">{tx("Date")}</Label>
                <Input
                  id="webinar-date"
                  type="date"
                  value={draft.date}
                  onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="webinar-time">{tx("Start time")}</Label>
                <Input
                  id="webinar-time"
                  type="time"
                  value={draft.time}
                  onChange={(e) => setDraft({ ...draft, time: e.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="webinar-timezone">{tx("Timezone")}</Label>
                <select
                  id="webinar-timezone"
                  className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                  value={draft.timezone}
                  onChange={(e) =>
                    setDraft({ ...draft, timezone: e.target.value })
                  }
                >
                  {zones.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="webinar-duration">
                  {tx("Length (minutes)")}
                </Label>
                <Input
                  id="webinar-duration"
                  type="number"
                  min={1}
                  max={1440}
                  value={draft.duration_minutes}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      duration_minutes: Number(e.target.value),
                    })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              {tx("Cancel")}
            </Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {tx("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!viewing}
        onOpenChange={(open) => !open && setViewing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx("Registrants")}</DialogTitle>
          </DialogHeader>
          {viewing && (
            <p className="text-sm text-muted-foreground">
              {formatSessionWhen(viewing)}
            </p>
          )}
          {viewingRegs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tx("No registrations yet.")}
            </p>
          ) : (
            <ul className="grid gap-2">
              {viewingRegs.map((reg) => (
                <li key={String(reg.id)} className="text-sm">
                  {reg.contact_id ? (
                    <Link
                      to={`/contacts/${reg.contact_id}/show`}
                      className="font-medium underline"
                    >
                      {reg.registrant_name || tx("Contact")}
                    </Link>
                  ) : (
                    <span className="font-medium">
                      {reg.registrant_name || tx("Contact")}
                    </span>
                  )}
                  {reg.registrant_email ? (
                    <span className="text-muted-foreground">
                      {" "}
                      · {reg.registrant_email}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );

  return body;
};
WebinarsPage.path = "/webinars";

export const MobileWebinarsPage = () => (
  <>
    <MobileHeader>
      <h1 className="text-xl font-semibold">{tx("Webinars")}</h1>
    </MobileHeader>
    <MobileContent>
      <WebinarsPage hideHeading />
    </MobileContent>
  </>
);
