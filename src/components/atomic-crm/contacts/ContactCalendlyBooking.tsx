import { useEffect, useRef, useState } from "react";
import { useRecordContext, useTranslate } from "ra-core";
import { ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Contact } from "../types";
import {
  buildCalendlyEmbedUrl,
  CALENDLY_WIDGET_SCRIPT,
  contactDisplayName,
  primaryContactEmail,
} from "./calendlyBooking";

declare global {
  interface Window {
    Calendly?: {
      initInlineWidget: (opts: {
        url: string;
        parentElement: HTMLElement;
        prefill?: {
          name?: string;
          firstName?: string;
          lastName?: string;
          email?: string;
        };
        utm?: {
          utmCampaign?: string;
          utmSource?: string;
          utmMedium?: string;
          utmContent?: string;
          utmTerm?: string;
        };
      }) => void;
    };
  }
}

function loadCalendlyScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Calendly) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>(
    `script[src="${CALENDLY_WIDGET_SCRIPT}"]`,
  );
  if (existing) {
    return new Promise((resolve, reject) => {
      if (window.Calendly) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Calendly script failed to load")),
        { once: true },
      );
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CALENDLY_WIDGET_SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Calendly script failed to load"));
    document.head.appendChild(script);
  });
}

export const ContactCalendlyBooking = () => {
  const record = useRecordContext<Contact>();
  const translate = useTranslate();
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  const name = record ? contactDisplayName(record) : "";
  const email = record ? primaryContactEmail(record.email_jsonb) : "";
  const url = record
    ? buildCalendlyEmbedUrl({
        contactId: record.id,
        name,
        firstName: record.first_name ?? "",
        lastName: record.last_name ?? "",
        email,
        salesId:
          record.sales_id == null ? record.sales_id : Number(record.sales_id),
      })
    : "";

  useEffect(() => {
    if (!open || !url) return;
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    host.replaceChildren();
    setLoadError(null);
    loadCalendlyScript()
      .then(() => {
        if (cancelled || !window.Calendly) return;
        window.Calendly.initInlineWidget({
          url,
          parentElement: host,
          prefill: {
            name,
            firstName: record?.first_name ?? "",
            lastName: record?.last_name ?? "",
            email,
          },
          utm: {
            utmSource: "crm",
            utmMedium: "lead-page",
            utmContent: `esy-contact-${record?.id}`,
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(
            translate("resources.contacts.book_meeting.load_error", {
              _: "The booking calendar could not be loaded. Try again in a moment.",
            }),
          );
        }
      });
    return () => {
      cancelled = true;
      host.replaceChildren();
    };
  }, [open, url, translate, name, email, record]);

  if (!record) return null;

  const title = translate("resources.contacts.book_meeting.title", {
    _: "Book a meeting",
  });

  return (
    <Card className="mt-4 mb-4 overflow-hidden">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start text-base font-semibold"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <CardContent className="pt-0">
          {loadError ? (
            <p className="text-sm text-destructive">{loadError}</p>
          ) : null}
          <div
            ref={hostRef}
            className="mb-16 w-full overflow-hidden rounded-md sm:mb-0"
            style={{ minWidth: 280, height: 700 }}
            data-testid="calendly-widget-host"
            data-url={url}
          />
        </CardContent>
      ) : null}
    </Card>
  );
};
