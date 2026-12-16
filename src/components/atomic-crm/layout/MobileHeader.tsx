import { MobileRefreshButton } from "./MobileRefreshButton";
import { LeadNotificationsBell } from "../leadFixes/LeadNotificationsBell";

import { LanguageSwitch } from "@/components/atomic-crm/i18n/LanguageSwitch";
const MobileHeader = ({ children }: { children: React.ReactNode }) => {
  return (
    <header className="fixed top-0 start-0 end-0 z-10 bg-secondary h-14 px-4 w-full flex justify-between items-center">
      {children}
      <LeadNotificationsBell />
      <LanguageSwitch className="px-2" />
      <MobileRefreshButton />
    </header>
  );
};

export default MobileHeader;
