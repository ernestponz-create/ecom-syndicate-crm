import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const Welcome = () => (
  <Card>
    <CardHeader className="px-4">
      <CardTitle>{tx("Your CRM Starter Kit")}</CardTitle>
    </CardHeader>
    <CardContent className="px-4">
      <p className="text-sm mb-4">
        <a
          href="https://marmelab.com/atomic-crm"
          className="underline hover:no-underline"
        >
          {tx("Atomic CRM")}
        </a>{" "}
        {tx("is a template designed to help you quickly build your own CRM.")}
      </p>
      <p className="text-sm mb-4">
        {tx(
          "This demo runs on a mock API, so you can explore and modify the data. It resets on reload. The full version uses Supabase for the backend.",
        )}
      </p>
      <p className="text-sm">
        {tx("Powered by")}{" "}
        <a
          href="https://marmelab.com/shadcn-admin-kit"
          className="underline hover:no-underline"
        >
          {tx("shadcn-admin-kit")}
        </a>
        {tx(", Atomic CRM is fully open-source. You can find the code at")}{" "}
        <a
          href="https://github.com/marmelab/atomic-crm"
          className="underline hover:no-underline"
        >
          {tx("marmelab/atomic-crm")}
        </a>
        .
      </p>
    </CardContent>
  </Card>
);
