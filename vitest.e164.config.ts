import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "src/components/atomic-crm/misc/formatPhoneToE164.test.ts",
      "src/components/atomic-crm/misc/isAssignedOnly.test.ts",
      "src/components/atomic-crm/leadFixes/*.test.ts",
      "src/components/atomic-crm/contracts/*.test.ts",
      "src/components/atomic-crm/callReports/*.test.ts",
    ],
  },
});
