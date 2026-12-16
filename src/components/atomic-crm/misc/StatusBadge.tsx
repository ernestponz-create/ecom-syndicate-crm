import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

import { useConfigurationContext } from "../root/ConfigurationContext";

import { tx } from "@/components/atomic-crm/i18n/tx";
type Tone = { bg: string; fg: string };

// "Ledger" pills: soft tinted background, strong text colour, always with a text label.
// Every status in the configuration gets one (cold, warm, hot, dnc, in-contract). A status
// we do not know about falls back to a tint of its configured colour so it is never blank.
const TONES: Record<string, Tone> = {
  hot: { bg: "#ffebdd", fg: "#b93e08" },
  warm: { bg: "#fff1cc", fg: "#8f6200" },
  cold: { bg: "#e3eefa", fg: "#1f5a9e" },
  dnc: { bg: "#e9eaed", fg: "#4b5563" },
  "in-contract": { bg: "#dcf1e4", fg: "#14683a" },
};

export const StatusBadge = ({
  status,
  className,
}: {
  status?: string | null;
  className?: string;
}) => {
  const { noteStatuses } = useConfigurationContext();
  if (!status) return null;
  const statusObject = noteStatuses?.find((s: any) => s.value === status);
  if (!statusObject) return null;

  const known = TONES[status];
  const tone: Tone = known ?? {
    bg: `color-mix(in srgb, ${statusObject.color} 25%, white)`,
    fg: "#1d1b18",
  };

  return (
    <span
      data-testid="status-badge"
      data-status={status}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12.5px] font-semibold leading-none",
        className,
      )}
      style={{ backgroundColor: tone.bg, color: tone.fg }}
    >
      {status === "dnc" ? (
        // hollow ring: reads as "off limits" even without colour
        <span
          aria-hidden
          className="inline-block size-2 rounded-full border-[1.5px] border-current"
        />
      ) : status === "in-contract" ? (
        <Check aria-hidden className="size-3" strokeWidth={3} />
      ) : (
        <span
          aria-hidden
          className="inline-block size-[7px] rounded-full bg-current"
        />
      )}
      {tx(statusObject.label)}
    </span>
  );
};
