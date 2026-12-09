import { useState } from "react";
import { useNotify, useRecordContext } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { GraduationCap } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../providers/supabase/supabase";
import {
  formatSlotTime,
  isOpenFuture,
  safeHttpUrl,
  useTrainingEnrollments,
  useTrainingSlots,
  type TrainingSlot,
} from "./trainingData";

const slotLabel = (s: TrainingSlot) =>
  `${formatSlotTime(s.starts_at, s.timezone)} · ${s.seats_taken}/${s.capacity} seats${s.is_test ? " · TEST" : ""}`;

/** Lead page: join one of the live group training sessions. Full sessions cannot be joined. */
export const ContactTrainingPanel = () => {
  const contact = useRecordContext<{ id: number }>();
  const notify = useNotify();
  const qc = useQueryClient();
  const { data: slots } = useTrainingSlots();
  const { data: enrollments } = useTrainingEnrollments();
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState<{
    next_slot_id: number | null;
    next_starts_at: string | null;
    next_timezone: string | null;
  } | null>(null);
  if (!contact?.id) return null;

  const mine = (enrollments ?? []).find((e) => e.contact_id === contact.id);
  const mySlot = mine ? (slots ?? []).find((s) => s.id === mine.slot_id) : null;
  const upcoming = (slots ?? []).filter(isOpenFuture);

  const refresh = () =>
    qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0]).startsWith("training_"),
    });

  const join = async (slotId: number) => {
    setBusy(true);
    setFull(null);
    const { data, error } = await getSupabaseClient().rpc(
      "training_join_slot",
      { p_slot_id: slotId, p_contact_id: contact.id },
    );
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    const r = data as any;
    if (r?.ok) {
      notify("Added to the training session", { type: "success" });
      setPick("");
    } else if (r?.error === "slot_full") {
      setFull(r);
      notify("That session is full", { type: "warning" });
    } else if (r?.error === "already_in_other_slot") {
      notify("This lead is already in another upcoming session", {
        type: "warning",
      });
    } else if (r?.error === "slot_closed") {
      notify("That session is closed", { type: "warning" });
    } else {
      notify(String(r?.error ?? "Could not join"), { type: "warning" });
    }
    refresh();
  };

  const leave = async () => {
    if (!mine) return;
    setBusy(true);
    const { error } = await getSupabaseClient().rpc("training_leave_slot", {
      p_enrollment_id: mine.id,
    });
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    refresh();
  };

  const link = mySlot ? safeHttpUrl(mySlot.join_link) : null;

  return (
    <Card data-testid="training-panel">
      <CardContent className="p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <GraduationCap className="size-4 text-muted-foreground" />
          <h3 className="text-base font-semibold">E-commerce training</h3>
        </div>
        {mine && mySlot ? (
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{slotLabel(mySlot)}</span>
            {link ? (
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 underline break-all"
              >
                Join link
              </a>
            ) : (
              <span className="text-muted-foreground">No join link yet</span>
            )}
            <div>
              <Button size="sm" variant="outline" disabled={busy} onClick={leave}>
                Take out of this session
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 text-sm">
            {upcoming.length === 0 ? (
              <span className="text-muted-foreground">
                No upcoming sessions yet.
              </span>
            ) : (
              <>
                <select
                  className="h-9 rounded-md border bg-background px-2"
                  value={pick}
                  onChange={(e) => {
                    setPick(e.target.value);
                    setFull(null);
                  }}
                  aria-label="Training session"
                >
                  <option value="">Choose a session</option>
                  {upcoming.map((s) => (
                    <option
                      key={s.id}
                      value={s.id}
                      disabled={s.seats_taken >= s.capacity}
                    >
                      {slotLabel(s)}
                      {s.seats_taken >= s.capacity ? " · FULL" : ""}
                    </option>
                  ))}
                </select>
                <div>
                  <Button
                    size="sm"
                    disabled={!pick || busy}
                    onClick={() => join(Number(pick))}
                  >
                    Join session
                  </Button>
                </div>
              </>
            )}
            {full ? (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2">
                That session is full.
                {full.next_slot_id && full.next_starts_at ? (
                  <>
                    {" "}
                    Next open session:{" "}
                    {formatSlotTime(
                      full.next_starts_at,
                      full.next_timezone || "America/New_York",
                    )}
                    .{" "}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => join(full.next_slot_id as number)}
                    >
                      Join the next open session
                    </Button>
                  </>
                ) : (
                  " No other open session yet."
                )}
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
