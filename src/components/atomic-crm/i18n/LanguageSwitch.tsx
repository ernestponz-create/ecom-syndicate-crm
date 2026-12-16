import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getUiLocale, setUiLocale } from "./tx";

/** Top-bar language switch: English ⇄ עברית (Gavriel, 2026-12-16). The page reloads in the new language. */
export const LanguageSwitch = ({ className }: { className?: string }) => {
  const isHebrew = getUiLocale() === "he";
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      data-testid="language-switch"
      title={isHebrew ? "Switch to English" : "החלפה לעברית"}
      onClick={() => setUiLocale(isHebrew ? "en" : "he")}
    >
      <Languages className="size-4" />
      <span lang={isHebrew ? "en" : "he"}>
        {isHebrew ? "English" : "עברית"}
      </span>
    </Button>
  );
};
