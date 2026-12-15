import { LeadMetrics } from "./LeadMetrics";
import { DueCallsCard } from "./DueCallsCard";
import { PushNotificationsCard } from "./PushNotificationsCard";
import {
  DashboardGreeting,
  NewLeadsChart,
  PipelineByStatus,
} from "./LeadCharts";

export const Dashboard = () => (
  <div className="mt-1">
    <DashboardGreeting />
    <DueCallsCard />
    <LeadMetrics />
    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
      <NewLeadsChart />
      <PipelineByStatus />
    </div>
    <PushNotificationsCard />
  </div>
);
