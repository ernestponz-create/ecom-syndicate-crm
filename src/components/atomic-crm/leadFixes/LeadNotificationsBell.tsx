import { useEffect, useRef } from "react";
import { Link } from "react-router";
import {
  useGetIdentity,
  useGetList,
  useGetMany,
  useNotify,
  useUpdateMany,
} from "ra-core";
import { Bell, PhoneMissed } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type LeadNotification = {
  id: number;
  contact_id: number;
  kind: "new_lead" | "assigned" | "unassigned" | "stale";
  created_at: string;
  read_at: string | null;
};

const ago = (iso: string) => {
  const m = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60000),
  );
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
};

/** Speed to lead: the assigned rep's unread "new lead" notices + their calls missing a result. */
export const LeadNotificationsBell = ({
  className,
}: {
  className?: string;
}) => {
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const [updateMany] = useUpdateMany();
  const { data: unread } = useGetList<LeadNotification>(
    "lead_notifications",
    {
      pagination: { page: 1, perPage: 20 },
      sort: { field: "created_at", order: "DESC" },
      filter: { "read_at@is": null },
    },
    {
      enabled: !!identity,
      refetchInterval: 30_000,
      refetchIntervalInBackground: true,
    },
  );
  const { total: missingResults } = useGetList(
    "call_check",
    {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "at", order: "DESC" },
      filter: { kind: "call_no_result", sales_id: identity?.id },
    },
    { enabled: !!identity, refetchInterval: 120_000 },
  );
  const { data: contacts } = useGetMany("contacts", {
    ids: Array.from(new Set((unread ?? []).map((n) => n.contact_id))),
  });

  // Toast when a new notice arrives while the CRM is open.
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!unread) return;
    if (seen.current) {
      const fresh = unread.filter((n) => !seen.current!.has(n.id));
      const freshUn = fresh.filter((n) => n.kind === "unassigned");
      const freshStale = fresh.filter((n) => n.kind === "stale");
      const freshMine = fresh.filter(
        (n) => n.kind !== "unassigned" && n.kind !== "stale",
      );
      if (freshStale.length) {
        notify(
          freshStale.length === 1
            ? "A lead of yours has had no activity for 14 days"
            : `${freshStale.length} of your leads have had no activity for 14 days`,
          { type: "info" },
        );
      }
      if (freshUn.length) {
        notify(
          freshUn.length === 1
            ? "New unassigned lead: open the bell and claim it"
            : `${freshUn.length} new unassigned leads: claim one`,
          { type: "info" },
        );
      }
      if (freshMine.length) {
        notify(
          freshMine.length === 1
            ? "New lead assigned to you: call them now"
            : `${freshMine.length} new leads assigned to you: call them now`,
          { type: "info" },
        );
      }
    }
    seen.current = new Set(unread.map((n) => n.id));
  }, [unread, notify]);

  if (!identity) return null;
  const count = (unread?.length ?? 0) + (missingResults ?? 0);
  const nameOf = (id: number) => {
    const c = contacts?.find((x) => x?.id === id);
    return c
      ? `${c.first_name ?? ""} ${c.last_name && c.last_name !== "-" ? c.last_name : ""}`.trim()
      : "Lead";
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative", className)}
          aria-label={`Notifications (${count})`}
          data-testid="lead-bell"
        >
          <Bell className="size-5" />
          {count > 0 && (
            <span
              className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[0.7rem] leading-5 text-center"
              data-testid="lead-bell-count"
            >
              {count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        data-testid="lead-bell-panel"
      >
        <div className="flex items-center justify-between px-3 py-2 border-b">
          <span className="font-semibold text-sm">Your new leads</span>
          {unread && unread.length > 0 && (
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() =>
                updateMany("lead_notifications", {
                  ids: unread
                    .filter((n) => n.kind !== "unassigned")
                    .map((n) => n.id),
                  data: { read_at: new Date().toISOString() },
                })
              }
            >
              Mark all read
            </Button>
          )}
        </div>
        {(missingResults ?? 0) > 0 && (
          <Link
            to="/call-check"
            className="flex items-center gap-2 px-3 py-2 border-b text-sm text-red-700 dark:text-red-300 hover:bg-muted"
          >
            <PhoneMissed className="size-4" />
            {missingResults} call{missingResults === 1 ? "" : "s"} in the phone
            log with no result: log them
          </Link>
        )}
        {unread && unread.length > 0 ? (
          <ul className="max-h-80 overflow-auto">
            {unread.map((n) => (
              <li key={n.id}>
                <Link
                  to={`/contacts/${n.contact_id}/show`}
                  className="block px-3 py-2 hover:bg-muted text-sm"
                  data-testid={`bell-item-${n.kind}`}
                  onClick={() => {
                    // Unassigned notices stay until somebody claims the lead.
                    if (n.kind === "unassigned") return;
                    updateMany("lead_notifications", {
                      ids: [n.id],
                      data: { read_at: new Date().toISOString() },
                    });
                  }}
                >
                  <div className="font-medium">
                    {n.kind === "stale"
                      ? "No activity for 14 days: "
                      : n.kind === "assigned"
                        ? "Assigned to you: "
                        : n.kind === "unassigned"
                          ? "Unassigned lead: "
                          : "New lead: "}
                    {nameOf(n.contact_id)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {ago(n.created_at)} ·{" "}
                    {n.kind === "unassigned"
                      ? "first to press Assign to me gets it"
                      : n.kind === "stale"
                        ? "call them or log why not"
                        : "call now"}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-3 py-4 text-sm text-muted-foreground">
            No new leads waiting.
          </div>
        )}
        <div className="px-3 py-2 border-t text-xs text-muted-foreground">
          Turn on phone alerts on the Dashboard to get these instantly.{" "}
          <Link className="underline" to="/call-check">
            Call check
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
};
