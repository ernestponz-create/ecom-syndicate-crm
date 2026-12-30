import { useState } from "react";
import { useNotify } from "ra-core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Check, CheckCircle2, ExternalLink, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDateTime } from "@/components/atomic-crm/i18n/tx";
import {
  addWalkInAttendee,
  finalizeSessionAttendance,
  loadSessionAttendance,
  toggleRegistrationAttendance,
  type WebinarSession,
} from "./webinarData";

function safeUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t) return null;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

export function LiveAttendanceDialog({
  session,
  onClose,
  onFinalized,
}: {
  session: WebinarSession | null;
  onClose: () => void;
  onFinalized: () => void;
}) {
  const notify = useNotify();
  const qc = useQueryClient();
  const [walkName, setWalkName] = useState("");
  const [walkEmail, setWalkEmail] = useState("");
  const [filter, setFilter] = useState("");

  const queryKey = ["missionctrl-webinar-live-attendance", session?.id];

  const attendanceQuery = useQuery({
    queryKey,
    queryFn: () => loadSessionAttendance(session!.id),
    enabled: Boolean(session),
    refetchInterval: 5000, // auto-refresh every 5 seconds without reload
  });

  const toggle = useMutation({
    mutationFn: ({ id, next }: { id: number | string; next: boolean }) =>
      toggleRegistrationAttendance(id, next),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: ["missionctrl-webinar-registrations"] });
    },
    onError: (e: Error) => notify(e.message, { type: "error" }),
  });

  const addWalkIn = useMutation({
    mutationFn: () => addWalkInAttendee(session!.id, walkName, walkEmail),
    onSuccess: () => {
      setWalkName("");
      setWalkEmail("");
      notify("Walk-in added and marked attended", { type: "success" });
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: ["missionctrl-webinar-registrations"] });
    },
    onError: (e: Error) => notify(e.message, { type: "error" }),
  });

  const finalize = useMutation({
    mutationFn: () => finalizeSessionAttendance(session!.id),
    onSuccess: (res) => {
      notify(
        `Attendance finalized: ${res.attended_count} attended, ${res.no_show_count} no-shows. No-show replay emails will send in ~1 hour.`,
        { type: "success" },
      );
      qc.invalidateQueries({ queryKey });
      onFinalized();
    },
    onError: (e: Error) => notify(e.message, { type: "error" }),
  });

  const rows = attendanceQuery.data ?? [];
  const attendedCount = rows.filter((r) => r.attended === true).length;
  const filteredRows = filter.trim()
    ? rows.filter((r) => {
        const q = filter.trim().toLowerCase();
        return (
          (r.registrant_name || "").toLowerCase().includes(q) ||
          (r.registrant_email || "").toLowerCase().includes(q) ||
          (r.store_url || "").toLowerCase().includes(q)
        );
      })
    : rows;

  return (
    <Dialog open={!!session} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Users className="size-5" />
                Live attendance
                <Badge variant="default" className="text-sm px-2.5 py-0.5">
                  {attendedCount} / {rows.length} here
                </Badge>
              </DialogTitle>
              {session && (
                <p className="text-xs text-muted-foreground mt-1">
                  {formatDateTime(new Date(session.starts_at), {
                    timeZone: session.timezone,
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                    timeZoneName: "short",
                  })}{" "}
                  · Auto-refreshes every 5s
                </p>
              )}
            </div>
            {session && (
              <div className="flex items-center gap-2">
                {session.attendance_finalized_at ? (
                  <Badge variant="secondary" className="gap-1">
                    <CheckCircle2 className="size-3.5" />
                    Finalized{" "}
                    {formatDateTime(new Date(session.attendance_finalized_at), {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Badge>
                ) : null}
                <Button
                  size="sm"
                  variant={session.attendance_finalized_at ? "outline" : "default"}
                  disabled={finalize.isPending}
                  onClick={() => finalize.mutate()}
                >
                  {session.attendance_finalized_at
                    ? "Re-finalize attendance"
                    : "Finalize attendance"}
                </Button>
              </div>
            )}
          </div>
        </DialogHeader>

        {/* Add walk-in bar */}
        <form
          className="flex flex-wrap gap-2 border-y py-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!walkName.trim() && !walkEmail.trim()) return;
            addWalkIn.mutate();
          }}
        >
          <Input
            placeholder="Walk-in name"
            className="flex-1 min-w-[140px]"
            value={walkName}
            onChange={(e) => setWalkName(e.target.value)}
          />
          <Input
            placeholder="Walk-in email"
            type="email"
            className="flex-1 min-w-[180px]"
            value={walkEmail}
            onChange={(e) => setWalkEmail(e.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={addWalkIn.isPending || (!walkName.trim() && !walkEmail.trim())}
          >
            <UserPlus className="size-4" />
            Add walk-in
          </Button>
        </form>

        {/* Quick search */}
        {rows.length > 5 && (
          <Input
            placeholder="Filter registrants by name, email, or store..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}

        {/* Registrant list */}
        <div className="flex-1 overflow-y-auto divide-y">
          {filteredRows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No registrants yet.
            </p>
          ) : (
            filteredRows.map((reg) => {
              const isHere = reg.attended === true;
              const url = safeUrl(reg.store_url);
              return (
                <div
                  key={String(reg.id)}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {reg.contact_id != null ? (
                        <Link
                          to={`/contacts/${reg.contact_id}/show`}
                          className="font-medium underline-offset-2 hover:underline"
                          target="_blank"
                        >
                          {reg.registrant_name || reg.registrant_email || "Unnamed"}
                        </Link>
                      ) : (
                        <span className="font-medium">
                          {reg.registrant_name || reg.registrant_email || "Unnamed"}
                        </span>
                      )}
                      {reg.auto_joined_at && (
                        <Badge variant="outline" className="text-[11px]">
                          joined (auto)
                        </Badge>
                      )}
                      {reg.is_walk_in && (
                        <Badge variant="secondary" className="text-[11px]">
                          walk-in
                        </Badge>
                      )}
                      {reg.attended === false && (
                        <Badge variant="secondary" className="text-[11px]">
                          no-show
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mt-0.5">
                      {reg.registrant_email && <span>{reg.registrant_email}</span>}
                      {url && (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 underline hover:text-foreground"
                        >
                          {reg.store_url}
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                      {reg.persona && (
                        <span className="rounded bg-muted px-1.5 py-0.5">
                          {reg.persona.replace(/_/g, " ")}
                        </span>
                      )}
                      {reg.bottleneck && (
                        <span className="rounded bg-muted px-1.5 py-0.5">
                          bottleneck: {reg.bottleneck.replace(/_/g, " ")}
                        </span>
                      )}
                    </div>
                  </div>
                  <Button
                    size="lg"
                    variant={isHere ? "default" : "outline"}
                    className={
                      isHere
                        ? "min-w-[140px] bg-emerald-600 hover:bg-emerald-700 text-white"
                        : "min-w-[140px]"
                    }
                    disabled={toggle.isPending}
                    onClick={() =>
                      toggle.mutate({ id: reg.id, next: !isHere })
                    }
                  >
                    <Check className="size-4" />
                    {isHere ? "Attended" : "Mark attended"}
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
