import { assertEquals } from "jsr:@std/assert@1";
import { phoneNumbers, toE164 } from "./normalize.ts";
import { buildList } from "./normalize.ts";

Deno.test("stored CRM formats normalise to +E.164", () => {
  assertEquals(toE164("+17404042554"), "+17404042554");
  assertEquals(toE164("p:+13478052900"), "+13478052900");
  assertEquals(toE164("p:5184508229"), "+15184508229");
  assertEquals(toE164("+1 757-266-6878"), "+17572666878");
  assertEquals(toE164("5127452741"), "+15127452741");
});

Deno.test("dialled formats", () => {
  assertEquals(toE164("17404042554"), "+17404042554");
  assertEquals(toE164("*6717404042554"), "+17404042554");
  assertEquals(toE164("011972547754255"), "+972547754255");
  assertEquals(toE164("00972547754255"), "+972547754255");
  assertEquals(toE164("0547754255"), null); // Israeli local, not NANP
  assertEquals(toE164("972547754255"), null); // no +, no 011: unknown country
  assertEquals(toE164("105"), null);
  assertEquals(toE164(""), null);
});

Deno.test("buildList keeps only dnc, flattens, dedupes", () => {
  const rows = [
    {
      id: 57,
      status: "dnc",
      phone_jsonb: [{ type: "Work", number: "+17404042554" }],
    },
    {
      id: 3,
      status: "dnc",
      phone_jsonb: [{ number: "p:+15550100102" }, { number: "5550100102" }],
    },
    { id: 4, status: "cold", phone_jsonb: [{ number: "+15550100103" }] },
    { id: 5, status: "dnc", phone_jsonb: null },
  ];
  assertEquals(buildList(rows), [
    { contact_id: 3, e164: "+15550100102", status: "dnc" },
    { contact_id: 5, e164: null, status: "dnc" },
    { contact_id: 57, e164: "+17404042554", status: "dnc" },
  ]);
  assertEquals(phoneNumbers(null), []);
});
