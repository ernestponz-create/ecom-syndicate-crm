import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";

export type AsideSectionProps = {
  title: string;
  children?: ReactNode;
  noGap?: boolean;
};

export function AsideSection({ title, children, noGap }: AsideSectionProps) {
  const isMobile = useIsMobile();
  return (
    <div
      className={cn(
        "mb-4 text-sm",
        !isMobile && "rounded-xl border bg-card px-5 py-4 shadow-xs",
      )}
    >
      <h3
        className={
          isMobile
            ? "text-lg font-semibold mb-2"
            : "mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
        }
      >
        {title}
      </h3>
      <div className={cn("flex flex-col", { "gap-1": !noGap })}>{children}</div>
    </div>
  );
}
