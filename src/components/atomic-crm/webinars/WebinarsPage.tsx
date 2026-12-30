import { useEffect, useMemo, useState } from "react";
import { useGetIdentity, useNotify } from "ra-core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Users, Video } from "lucide-react";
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
  DEFAULT_MAX_ATTENDEES,
  DEFAULT_REG_CAP_MULTIPLIER,
  cancelSession,
  liveRegistrationCount,
  loadRegistrations,
  loadReminderCounts,
  loadServerState,
  loadSessions,
  loadWebinarSettings,
  registrationCap,
  saveReplayVideoUrl,
  saveSession,
  sessionServerBadge,
  sortSessions,
  type WebinarRegistration,
  type WebinarServerState,
  type WebinarSession,
} from "./webinarData";
import {
  listTimeZones,
  readLastTimezone,
  rememberTimezone,
  utcIsoToZonedInputs,
  zonedLocalToUtcIso,
} from "./zonedTime";
import { LiveAttendanceDialog } from "./LiveAttendanceDialog";

const KEYS = {
  sessions: ["missionctrl-webinar-sessions"],
  registrations: ["missionctrl-webinar-registrations"],
  serverState: ["missionctrl-webinar-server-state"],
  settings: ["missionctrl-webinar-settings"],
  reminderCounts: ["missionctrl-webinar-reminder-counts"],
};

type Draft = {
  id?: string;
  date: string;
  time: string;
  timezone: string;
  duration_minutes: number;
  max_attendees: number;
  registration_cap_multiplier: number;
};

const blankDraft = (): Draft => ({
  date: "",
  time: "19:00",
  timezone: readLastTimezone(),
  duration_minutes: 60,
  max_attendees: DEFAULT_MAX_ATTENDEES,
  registration_cap_multiplier: DEFAULT_REG_CAP_MULTIPLIER,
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

function ReadinessMeta({ session }: { session: WebinarSession }) {
  if (!session.readiness_status) return null;
  const checkedAt = session.readiness_checked_at
    ? formatDateTime(new Date(session.readiness_checked_at), {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;
  const label =
    session.readiness_status === "passed"
      ? "Test passed"
      : session.readiness_status === "rebuilding"
        ? "Rebuilding"
        : session.readiness_status === "failed"
          ? "Test failed"
          : "Test pending";
  const cls =
    session.readiness_status === "passed"
      ? "text-emerald-700"
      : session.readiness_status === "failed"
        ? "text-destructive"
        : "text-muted-foreground";
  return (
    <div className={`text-[11px] mt-1 ${cls}`}>
      {label}
      {checkedAt ? ` · ${checkedAt}` : ""}
    </div>
  );
}

function SessionTable({
  title,
  sessions,
  registrations,
  reminderCounts,
  serverState,
  serverAutomationEnabled,
  admin,
  onEdit,
  onCancel,
  onOpenAttendance,
}: {
  title: string;
  sessions: WebinarSession[];
  registrations: WebinarRegistration[];
  reminderCounts: Record<string, number>;
  serverState: WebinarServerState | null;
  serverAutomationEnabled: boolean;
  admin: boolean;
  onEdit: (session: WebinarSession) => void;
  onCancel: (session: WebinarSession) => void;
  onOpenAttendance: (session: WebinarSession) => void;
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
              const cap = registrationCap(
                session.max_attendees,
                session.registration_cap_multiplier,
              );
              const isFull = count >= cap;
              const remindersSent = reminderCounts[session.id] ?? 0;
              const srv = sessionServerBadge(
                session,
                serverState,
                serverAutomationEnabled,
              );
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
                    {session.timezone} · {session.duration_minutes} min ·{" "}
                    {session.max_attendees} max live
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {cancelled ? (
                      <Badge variant="secondary">{tx("Cancelled")}</Badge>
                    ) : new Date(session.starts_at).getTime() < Date.now() ? (
                      <Badge variant="outline">{tx("Past")}</Badge>
                    ) : isFull ? (
                      <Badge variant="secondary">{tx("Full")}</Badge>
                    ) : (
                      <Badge>{tx("Upcoming")}</Badge>
                    )}
                    <Badge variant={srv.variant}>Server: {srv.label}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {count} / {cap} registered · {remindersSent} emails sent
                    </span>
                  </div>
                  <ReadinessMeta session={session} />
                  {!cancelled && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => onOpenAttendance(session)}
                      >
                        <Users className="size-4" />
                        Live attendance
                      </Button>
                      {admin && (
                        <>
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
                        </>
                      )}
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
                <TableHead>{tx("Registrations")}</TableHead>
                <TableHead>{tx("Server & test")}</TableHead>
                <TableHead>{tx("Emails")}</TableHead>
                <TableHead>{tx("Status")}</TableHead>
                <TableHead className="text-end">{tx("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => {
                const count = liveRegistrationCount(registrations, session.id);
                const cap = registrationCap(
                  session.max_attendees,
                  session.registration_cap_multiplier,
                );
                const isFull = count >= cap;
                const remindersSent = reminderCounts[session.id] ?? 0;
                const srv = sessionServerBadge(
                  session,
                  serverState,
                  serverAutomationEnabled,
                );
                const cancelled = !!session.cancelled_at;
                return (
                  <TableRow key={session.id}>
                    <TableCell>
                      <div className="font-medium">
                        {formatSessionWhen(session)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {session.timezone} · {session.duration_minutes} min
                      </div>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="link"
                        className="h-auto p-0"
                        onClick={() => onOpenAttendance(session)}
                      >
                        {count} / {cap}
                      </Button>
                      <div className="text-xs text-muted-foreground">
                        {session.max_attendees} max live (
                        {session.registration_cap_multiplier}x)
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={srv.variant}>{srv.label}</Badge>
                      <ReadinessMeta session={session} />
                    </TableCell>
                    <TableCell>
                      <span className="text-sm">{remindersSent} sent</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1 items-start">
                        {cancelled ? (
                          <Badge variant="secondary">{tx("Cancelled")}</Badge>
                        ) : new Date(session.starts_at).getTime() < Date.now() ? (
                          <Badge variant="outline">{tx("Past")}</Badge>
                        ) : isFull ? (
                          <Badge variant="secondary">{tx("Full")}</Badge>
                        ) : (
                          <Badge>{tx("Upcoming")}</Badge>
                        )}
                        {session.attendance_finalized_at && (
                          <span className="text-[11px] text-emerald-700">
                            Attendance finalized
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="flex justify-end gap-2">
                        {!cancelled && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenAttendance(session)}
                          >
                            <Users className="size-4" />
                            Live attendance
                          </Button>
                        )}
                        {admin && !cancelled && (
                          <>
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
                          </>
                        )}
                      </div>
                    </TableCell>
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
  const [attendanceSessionId, setAttendanceSessionId] = useState<string | null>(
    null,
  );
  const [replayInput, setReplayInput] = useState("");

  const sessionsQuery = useQuery({
    queryKey: KEYS.sessions,
    queryFn: loadSessions,
  });
  const registrationsQuery = useQuery({
    queryKey: KEYS.registrations,
    queryFn: loadRegistrations,
  });
  const serverStateQuery = useQuery({
    queryKey: KEYS.serverState,
    queryFn: loadServerState,
  });
  const settingsQuery = useQuery({
    queryKey: KEYS.settings,
    queryFn: loadWebinarSettings,
  });
  const reminderCountsQuery = useQuery({
    queryKey: KEYS.reminderCounts,
    queryFn: loadReminderCounts,
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setReplayInput(settingsQuery.data.replay_video_url || "");
    }
  }, [settingsQuery.data?.replay_video_url]);

  const reload = () => {
    qc.invalidateQueries({ queryKey: KEYS.sessions });
    qc.invalidateQueries({ queryKey: KEYS.registrations });
    qc.invalidateQueries({ queryKey: KEYS.serverState });
    qc.invalidateQueries({ queryKey: KEYS.reminderCounts });
    qc.invalidateQueries({ queryKey: KEYS.settings });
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
      const maxAttendees = Number(draft.max_attendees);
      if (!Number.isInteger(maxAttendees) || maxAttendees < 1 || maxAttendees > 500) {
        throw new Error(tx("Max attendees must be between 1 and 500"));
      }
      const multiplier = Number(draft.registration_cap_multiplier);
      if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 10) {
        throw new Error(tx("Registration cap multiplier must be between 1 and 10"));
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
          max_attendees: maxAttendees,
          registration_cap_multiplier: Math.round(multiplier * 100) / 100,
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

  const saveReplay = useMutation({
    mutationFn: () => saveReplayVideoUrl(replayInput, admin),
    onSuccess: () => {
      notify("Replay video link saved", { type: "success" });
      qc.invalidateQueries({ queryKey: KEYS.settings });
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
  const serverState = serverStateQuery.data ?? null;
  const settings = settingsQuery.data;
  const reminderCounts = reminderCountsQuery.data ?? {};
  const { upcoming, past } = sortSessions(sessions);
  const attendanceSession =
    sessions.find((s) => s.id === attendanceSessionId) ?? null;

  const editSession = (session: WebinarSession) => {
    const local = utcIsoToZonedInputs(session.starts_at, session.timezone);
    setDraft({
      id: session.id,
      date: local.date,
      time: local.time,
      timezone: session.timezone,
      duration_minutes: session.duration_minutes,
      max_attendees: session.max_attendees,
      registration_cap_multiplier: session.registration_cap_multiplier,
    });
  };

  const body = (
    <div className="flex flex-col gap-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!hideHeading && (
            <h1 className="text-2xl font-semibold">{tx("Webinars")}</h1>
          )}
          <p className="text-sm text-muted-foreground">
            {tx(
              "MissionCtrl webinar dates, live presenter attendance, and server readiness.",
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

      {settings && !settings.real_reminders_enabled && (
        <div className="rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Real-lead email reminders & no-show replay emails are currently switched OFF pending copy approval.
        </div>
      )}

      {/* Global Replay Video Link */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Video className="size-4" />
            No-show replay video link (global)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="https://... (leave blank to skip replay emails)"
              value={replayInput}
              disabled={!admin}
              onChange={(e) => setReplayInput(e.target.value)}
              className="flex-1 min-w-[240px]"
            />
            {admin && (
              <Button
                size="sm"
                variant="outline"
                disabled={saveReplay.isPending}
                onClick={() => saveReplay.mutate()}
              >
                Save link
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1.5">
            Sent automatically ~1 hour after a presenter clicks Finalize attendance — only to confirmed no-shows.
          </p>
        </CardContent>
      </Card>

      {sessionsQuery.error && (
        <p className="text-sm text-destructive">
          {(sessionsQuery.error as Error).message}
        </p>
      )}
      <SessionTable
        title={tx("Upcoming")}
        sessions={upcoming}
        registrations={registrations}
        reminderCounts={reminderCounts}
        serverState={serverState}
        serverAutomationEnabled={settings?.server_automation_enabled ?? true}
        admin={admin}
        onEdit={editSession}
        onCancel={(session) => cancel.mutate(session)}
        onOpenAttendance={(s) => setAttendanceSessionId(s.id)}
      />
      <SessionTable
        title={tx("Past")}
        sessions={past}
        registrations={registrations}
        reminderCounts={reminderCounts}
        serverState={serverState}
        serverAutomationEnabled={settings?.server_automation_enabled ?? true}
        admin={admin}
        onEdit={editSession}
        onCancel={(session) => cancel.mutate(session)}
        onOpenAttendance={(s) => setAttendanceSessionId(s.id)}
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
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z}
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
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1">
                  <Label htmlFor="webinar-max-attendees">
                    {tx("Max live attendees")}
                  </Label>
                  <Input
                    id="webinar-max-attendees"
                    type="number"
                    min={1}
                    max={500}
                    value={draft.max_attendees}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        max_attendees: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="webinar-cap-mult">
                    {tx("Registration cap ratio")}
                  </Label>
                  <Input
                    id="webinar-cap-mult"
                    type="number"
                    step="0.1"
                    min={1}
                    max={10}
                    value={draft.registration_cap_multiplier}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        registration_cap_multiplier: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Registration cap:{" "}
                <strong>
                  {registrationCap(
                    draft.max_attendees,
                    draft.registration_cap_multiplier,
                  )}
                </strong>{" "}
                registrations (full sessions roll over to the next open date).
              </p>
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

      <LiveAttendanceDialog
        session={attendanceSession}
        onClose={() => setAttendanceSessionId(null)}
        onFinalized={reload}
      />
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
