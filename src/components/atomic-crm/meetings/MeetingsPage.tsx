import { MeetingsListContent } from "./MeetingsListContent";
import { MobileContent } from "../layout/MobileContent";
import MobileHeader from "../layout/MobileHeader";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const MeetingsPage = () => (
  <div className="flex flex-col gap-4 pb-8">
    <h1 className="text-2xl font-semibold">{tx("Meetings")}</h1>
    <MeetingsListContent />
  </div>
);
MeetingsPage.path = "/meetings";

export const MobileMeetingsPage = () => (
  <>
    <MobileHeader>
      <h1 className="text-xl font-semibold">{tx("Meetings")}</h1>
    </MobileHeader>
    <MobileContent>
      <MeetingsListContent />
    </MobileContent>
  </>
);
