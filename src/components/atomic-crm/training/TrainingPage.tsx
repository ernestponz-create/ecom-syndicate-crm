import { useMemo, useState } from "react";
import { useGetIdentity, useNotify } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ExternalLink, Users, Video } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MobileContent } from "../layout/MobileContent";
import MobileHeader from "../layout/MobileHeader";
import { getSupabaseClient } from "../providers/supabase/supabase";
import {
  OUTCOMES,
  SUGGESTED_SCHEDULE,
  formatSlotTime,
  repName,
  safeHttpUrl,
  useTrainingEnrollments,
  useTrainingReps,
  useTrainingRooms,
  useTrainingSlots,
  zonedLocalToIso,
  type TrainingEnrollment,
  type TrainingRoom,
  type TrainingSlot,
} from "./trainingData";

const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

const useRefresh = () => {
  const qc = useQueryClient();
  return () =>
    qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0]).startsWith("training_"),
    });
};

const NewSlotForm = () => {
  const notify = useNotify();
  const refresh = useRefresh();
  const { identity } = useGetIdentity();
  const [local, setLocal] = useState("");
  const [tz, setTz] = useState("America/New_York");
  const [capacity, setCapacity] = useState(20);
  const [roomSize, setRoomSize] = useState(4);
  const [link, setLink] = useState("");
  const [title, setTitle] = useState("E-commerce training");
  const [isTest, setIsTest] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!local) return notify("Pick a date and time", { type: "warning" });
    setBusy(true);
    const { error } = await getSupabaseClient()
      .from("training_slots")
      .insert({
        title: title.trim() || "E-commerce training",
        starts_at: zonedLocalToIso(local, tz),
        timezone: tz,
        capacity,
        room_size: roomSize,
        join_link: link.trim() || null,
        is_test: isTest,
        created_by: identity?.id ?? null,
      });
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    notify("Session added", { type: "success" });
    setLocal("");
    setLink("");
    refresh();
  };

  return (
    <Card>
      <CardContent className="p-4 flex flex-col gap-3">
        <h3 className="text-base font-semibold">Add a session (admins)</h3>
        <div className="grid gap-2 md:grid-cols-3 text-sm">
          <label className="flex flex-col gap-1">
            Title
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            Date and time
            <Input
              type="datetime-local"
              value={local}
              onChange={(e) => setLocal(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            Time zone of that time
            <select className={selectCls} value={tz} onChange={(e) => setTz(e.target.value)}>
              <option value="America/New_York">New York (ET)</option>
              <option value="Asia/Jerusalem">Israel</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Seats (15 to 20)
            <select
              className={selectCls}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
            >
              {[15, 16, 17, 18, 19, 20].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Leads per breakout room
            <select
              className={selectCls}
              value={roomSize}
              onChange={(e) => setRoomSize(Number(e.target.value))}
            >
              {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Join link
            <Input
              placeholder="https://…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isTest}
            onChange={(e) => setIsTest(e.target.checked)}
          />
          This is a TEST session
        </label>
        <div>
          <Button size="sm" disabled={busy} onClick={save}>
            Add session
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

const LeadRow = ({
  e,
  canEdit,
}: {
  e: TrainingEnrollment;
  canEdit: boolean;
}) => {
  const notify = useNotify();
  const refresh = useRefresh();
  const [outcome, setOutcome] = useState<string>(e.outcome ?? "");
  const [notes, setNotes] = useState(e.outcome_notes ?? "");
  const [busy, setBusy] = useState(false);
  const name =
    [e.contacts?.first_name, e.contacts?.last_name].filter(Boolean).join(" ") ||
    `Lead #${e.contact_id}`;
  const phone = e.contacts?.phone_jsonb?.[0]?.number;

  const save = async () => {
    setBusy(true);
    const { error } = await getSupabaseClient().rpc("training_log_outcome", {
      p_enrollment_id: e.id,
      p_outcome: outcome || null,
      p_notes: notes,
    });
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    notify("Outcome saved", { type: "success" });
    refresh();
  };

  return (
    <div
      className="flex flex-col gap-1 border-t py-2 text-sm"
      data-testid="training-lead"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={`/contacts/${e.contact_id}/show`}
          className="font-medium hover:underline"
        >
          {name}
        </Link>
        {phone ? <span className="text-muted-foreground">{phone}</span> : null}
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={selectCls}
            value={outcome}
            onChange={(ev) => setOutcome(ev.target.value)}
            aria-label="Outcome"
          >
            <option value="">No outcome yet</option>
            {OUTCOMES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Input
            className="max-w-sm"
            placeholder="Notes"
            value={notes}
            onChange={(ev) => setNotes(ev.target.value)}
          />
          <Button size="sm" disabled={busy} onClick={save}>
            Save
          </Button>
        </div>
      ) : (
        <div className="text-muted-foreground">
          {OUTCOMES.find((o) => o.value === e.outcome)?.label ?? "No outcome yet"}
          {e.outcome_notes ? ` · ${e.outcome_notes}` : ""}
        </div>
      )}
    </div>
  );
};

const RoomBox = ({
  room,
  leads,
  isAdmin,
  myId,
}: {
  room: TrainingRoom;
  leads: TrainingEnrollment[];
  isAdmin: boolean;
  myId?: number;
}) => {
  const notify = useNotify();
  const refresh = useRefresh();
  const { data: reps } = useTrainingReps();
  const canEdit = isAdmin || (myId != null && room.rep_id === myId);
  const setRep = async (v: string) => {
    const { error } = await getSupabaseClient()
      .from("training_rooms")
      .update({ rep_id: v ? Number(v) : null })
      .eq("id", room.id);
    if (error) return notify(error.message, { type: "error" });
    refresh();
  };
  return (
    <div className="rounded-md border p-3" data-testid="training-room">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">
          {room.name} · {leads.length} lead{leads.length === 1 ? "" : "s"}
        </span>
        {isAdmin ? (
          <select
            className={selectCls}
            value={room.rep_id ?? ""}
            onChange={(e) => setRep(e.target.value)}
            aria-label="Rep for this room"
          >
            <option value="">No rep yet</option>
            {(reps ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {repName(r)}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-sm text-muted-foreground">
            Rep: {repName(room.sales) || "not assigned"}
          </span>
        )}
      </div>
      {leads.map((e) => (
        <LeadRow key={e.id} e={e} canEdit={canEdit} />
      ))}
    </div>
  );
};

const MakeRooms = ({ slot }: { slot: TrainingSlot }) => {
  const notify = useNotify();
  const refresh = useRefresh();
  const { data: reps } = useTrainingReps();
  const [chosen, setChosen] = useState<number[]>([]);
  const [size, setSize] = useState(slot.room_size);
  const [busy, setBusy] = useState(false);
  const toggle = (id: number) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const go = async () => {
    setBusy(true);
    const { error } = await getSupabaseClient().rpc("training_make_rooms", {
      p_slot_id: slot.id,
      p_rep_ids: chosen,
      p_room_size: size,
    });
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    notify("Breakout rooms built", { type: "success" });
    refresh();
  };
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted/50 p-3 text-sm">
      <span className="font-medium">
        Build breakout rooms (one room per {size} leads, one rep per room, in the
        order ticked). This replaces the current rooms for this session.
      </span>
      <div className="flex flex-wrap gap-3">
        {(reps ?? []).map((r) => (
          <label key={r.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={chosen.includes(r.id)}
              onChange={() => toggle(r.id)}
            />
            {repName(r)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          Leads per room
          <select
            className={selectCls}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          >
            {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <Button size="sm" disabled={busy} onClick={go}>
          Build rooms
        </Button>
      </div>
    </div>
  );
};

const SlotCard = ({
  slot,
  rooms,
  leads,
  isAdmin,
  myId,
  mineOnly,
}: {
  slot: TrainingSlot;
  rooms: TrainingRoom[];
  leads: TrainingEnrollment[];
  isAdmin: boolean;
  myId?: number;
  mineOnly: boolean;
}) => {
  const link = safeHttpUrl(slot.join_link);
  const full = slot.seats_taken >= slot.capacity;
  const visibleRooms = mineOnly ? rooms.filter((r) => r.rep_id === myId) : rooms;
  const unroomed = leads.filter((l) => l.room_id == null);
  return (
    <Card data-testid="training-slot">
      <CardContent className="p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col">
            <span className="text-base font-semibold">
              {slot.title}
              {slot.is_test ? (
                <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  TEST
                </span>
              ) : null}
            </span>
            <span className="text-sm font-medium">
              {formatSlotTime(slot.starts_at, "America/New_York")}
            </span>
            <span className="text-sm text-muted-foreground">
              {formatSlotTime(slot.starts_at, "Asia/Jerusalem")}
            </span>
          </div>
          <span
            className={
              "rounded-full px-2 py-0.5 text-xs font-medium " +
              (full ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800")
            }
          >
            {slot.seats_taken}/{slot.capacity} seats{full ? " · FULL" : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Video className="size-4 text-muted-foreground" />
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-blue-700 underline break-all"
            >
              Join link <ExternalLink className="size-3" />
            </a>
          ) : (
            <span className="text-muted-foreground">No join link yet</span>
          )}
          <span className="text-muted-foreground">
            Status: {slot.status} · {slot.room_size} leads per room
          </span>
        </div>
        {isAdmin ? <MakeRooms slot={slot} /> : null}
        {visibleRooms.length === 0 && mineOnly ? (
          <span className="text-sm text-muted-foreground">
            You have no breakout room in this session.
          </span>
        ) : null}
        <div className="flex flex-col gap-2">
          {visibleRooms.map((r) => (
            <RoomBox
              key={r.id}
              room={r}
              leads={leads.filter((l) => l.room_id === r.id)}
              isAdmin={isAdmin}
              myId={myId}
            />
          ))}
        </div>
        {!mineOnly ? (
          <div className="text-sm">
            <span className="flex items-center gap-1 font-medium">
              <Users className="size-4" />
              {rooms.length ? "Not in a room yet" : "Joined leads"} (
              {unroomed.length})
            </span>
            {unroomed.map((l) => (
              <div key={l.id} className="py-0.5">
                <Link
                  to={`/contacts/${l.contact_id}/show`}
                  className="hover:underline"
                >
                  {[l.contacts?.first_name, l.contacts?.last_name]
                    .filter(Boolean)
                    .join(" ") || `Lead #${l.contact_id}`}
                </Link>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};

export const TrainingContent = () => {
  const { identity } = useGetIdentity();
  const isAdmin = Boolean(identity?.administrator);
  const myId = identity?.id != null ? Number(identity.id) : undefined;
  const { data: slots } = useTrainingSlots();
  const { data: rooms } = useTrainingRooms();
  const { data: enrollments } = useTrainingEnrollments();
  const [mineOnly, setMineOnly] = useState<boolean | null>(null);
  const showMine = mineOnly ?? !isAdmin;

  const list = useMemo(() => {
    const now = Date.now() - 3 * 3600_000;
    const all = (slots ?? []).filter((s) => s.status !== "canceled");
    const withMine = showMine
      ? all.filter((s) =>
          (rooms ?? []).some((r) => r.slot_id === s.id && r.rep_id === myId),
        )
      : all;
    return {
      upcoming: withMine.filter((s) => Date.parse(s.starts_at) >= now),
      past: withMine
        .filter((s) => Date.parse(s.starts_at) < now)
        .reverse(),
    };
  }, [slots, rooms, showMine, myId]);

  const card = (s: TrainingSlot) => (
    <SlotCard
      key={s.id}
      slot={s}
      rooms={(rooms ?? []).filter((r) => r.slot_id === s.id)}
      leads={(enrollments ?? []).filter((e) => e.slot_id === s.id)}
      isAdmin={isAdmin}
      myId={myId}
      mineOnly={showMine}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border border-dashed p-3 text-sm">
        <span className="font-medium">Suggested schedule (a proposal only, nothing is scheduled):</span>{" "}
        {SUGGESTED_SCHEDULE}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={showMine}
          onChange={(e) => setMineOnly(e.target.checked)}
        />
        Show only my breakout rooms
      </label>
      {isAdmin ? <NewSlotForm /> : null}
      <h2 className="text-lg font-semibold">Upcoming sessions</h2>
      {list.upcoming.length === 0 ? (
        <span className="text-sm text-muted-foreground">
          {showMine
            ? "No breakout room is assigned to you yet."
            : "No sessions yet."}
        </span>
      ) : (
        list.upcoming.map(card)
      )}
      {list.past.length ? (
        <>
          <h2 className="text-lg font-semibold">Past sessions</h2>
          {list.past.map(card)}
        </>
      ) : null}
    </div>
  );
};

export const TrainingPage = () => (
  <div className="flex flex-col gap-4 pb-8">
    <h1 className="text-2xl font-semibold">E-commerce training</h1>
    <TrainingContent />
  </div>
);
TrainingPage.path = "/training";

export const MobileTrainingPage = () => (
  <>
    <MobileHeader>
      <h1 className="text-xl font-semibold">E-commerce training</h1>
    </MobileHeader>
    <MobileContent>
      <TrainingContent />
    </MobileContent>
  </>
);
