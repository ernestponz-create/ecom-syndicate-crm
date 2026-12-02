import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  buildSubmissionBody,
  companyAddress,
  leadEmail,
  leadName,
  leadPhone,
  statusAfterSigned,
  type ContractSettings,
} from "./contractFields.ts";

const S: ContractSettings = {
  enabled: true,
  docuseal_base_url: "https://sign.example",
  template_id: 7,
  provider_name: "Gavriel Ponz",
  provider_email: "ernestponz@gmail.com",
  signing_order: "provider_first",
  plan_name: "DFY",
  fee_text: "$10,000 per year",
  term_text: "1 year",
  expire_days: 14,
};
const C = {
  id: 5,
  first_name: "Jane",
  last_name: "Doe",
  email_jsonb: [{ email: "bad" }, { email: "Jane@Example.com" }],
  phone_jsonb: [{ number: "+1 212 555 0100" }],
};

Deno.test("mapping basics", () => {
  assertEquals(leadName(C), "Jane Doe");
  assertEquals(leadName({ id: 1, first_name: "Jane", last_name: "-" }), "Jane");
  assertEquals(leadEmail(C), "jane@example.com");
  assertEquals(leadEmail({ id: 1, email_jsonb: [] }), null);
  assertEquals(leadPhone(C), "+1 212 555 0100");
  assertEquals(leadPhone({ ...C, phone_invalid: true }), "");
  assertEquals(
    companyAddress({
      address: "1 Main St",
      city: "Austin",
      state_abbr: "TX",
      zipcode: "73301",
      country: "USA",
    }),
    "1 Main St, Austin, TX 73301, USA",
  );
  assertEquals(companyAddress(null), "");
});

Deno.test(
  "provider first: order, values, read-only, no email for missing company",
  () => {
    const b = buildSubmissionBody(S, C, null, {
      contractId: 9,
      now: new Date("2026-12-02T20:00:00Z"),
    });
    assertEquals(b.order, "preserved");
    assertEquals(b.send_email, true);
    assertEquals(
      b.submitters.map((s) => [s.role, s.order]),
      [
        ["Provider", 0],
        ["Client", 1],
      ],
    );
    assertEquals(b.submitters[0].email, "ernestponz@gmail.com");
    assertEquals(b.submitters[1].email, "jane@example.com");
    assertEquals(b.submitters[1].values["Client Name"], "Jane Doe");
    assertEquals(b.submitters[1].values["Company"], "");
    assertEquals(b.submitters[0].values["Effective Date"], "December 2, 2026");
    assertEquals(b.submitters[1].readonly_fields, ["Client Email"]);
    assertEquals(b.expire_at.slice(0, 10), "2026-12-16");
  },
);

Deno.test("lead first flips the order; no email throws", () => {
  const b = buildSubmissionBody(
    { ...S, signing_order: "lead_first" },
    C,
    null,
    { contractId: 1 },
  );
  assertEquals(
    b.submitters.map((s) => [s.role, s.order]),
    [
      ["Client", 0],
      ["Provider", 1],
    ],
  );
  assertThrows(() =>
    buildSubmissionBody(S, { id: 1 }, null, { contractId: 1 }),
  );
  assertThrows(() =>
    buildSubmissionBody({ ...S, template_id: null }, C, null, {
      contractId: 1,
    }),
  );
});

Deno.test("status machine", () => {
  assertEquals(
    statusAfterSigned("Provider", { provider: true, lead: false }),
    "provider_signed",
  );
  assertEquals(
    statusAfterSigned("Client", { provider: false, lead: true }),
    "lead_signed",
  );
  assertEquals(
    statusAfterSigned("Client", { provider: true, lead: true }),
    "completed",
  );
});
