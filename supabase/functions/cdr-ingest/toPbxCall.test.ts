import { assertEquals } from "jsr:@std/assert@1";
import { phoneKey, toPbxCall } from "./toPbxCall.ts";

const outbound = {
  uniqueid: "1796317937.501",
  channel: "PJSIP/102-000000a1",
  dstchannel: "PJSIP/telnyx-ecom-pbx-000000b0",
  lastapp: "Dial",
  src: "+16465550102",
  dst: "12125550041",
  dcontext: "from-internal",
  disposition: "ANSWERED",
  duration: "40",
  billsec: "28",
  did: "",
  cnum: "102",
  linkedid: "1796317937.501",
  answered_ext: "",
};

const inboundAnswered = {
  uniqueid: "1796318000.600",
  channel: "PJSIP/telnyx-ecom-pbx-000000c0",
  dstchannel: "PJSIP/600-000000c1",
  lastapp: "Dial",
  src: "12125550099",
  dst: "600",
  dcontext: "from-trunk",
  disposition: "ANSWERED",
  duration: "55",
  billsec: "40",
  did: "16466988860",
  cnum: "",
  linkedid: "1796318000.600",
  answered_ext: "102",
};

Deno.test("phoneKey strips a leading 1 from 11-digit US numbers", () => {
  assertEquals(phoneKey("+12125550041"), "2125550041");
  assertEquals(phoneKey("12125550041"), "2125550041");
  assertEquals(phoneKey(""), null);
});

Deno.test(
  "outbound uses the channel extension; answered_ext is ignored",
  () => {
    const c = toPbxCall({ ...outbound, answered_ext: "105" });
    assertEquals(c?.direction, "outbound");
    assertEquals(c?.extension, "102");
    assertEquals(c?.linkedid, "1796317937.501");
    assertEquals(c?.dst_key, "2125550041");
    assertEquals(c?.billsec, 28);
  },
);

Deno.test("outbound still works when the new CSV columns are missing", () => {
  const { linkedid: _l, answered_ext: _a, ...old } = outbound;
  const c = toPbxCall(old);
  assertEquals(c?.direction, "outbound");
  assertEquals(c?.extension, "102");
  assertEquals(c?.linkedid, null);
});

Deno.test("inbound uses answered_ext when it is a 3–4 digit extension", () => {
  const c = toPbxCall(inboundAnswered);
  assertEquals(c?.direction, "inbound");
  assertEquals(c?.extension, "102");
  assertEquals(c?.linkedid, "1796318000.600");
  assertEquals(c?.dst_key, "2125550099");
  // Must not fall back to dstchannel (ring group 600)
  assertEquals(c?.extension !== "600", true);
});

Deno.test(
  "inbound extension is null when answered_ext is missing or not an extension",
  () => {
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: "" })?.extension,
      null,
    );
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: undefined })?.extension,
      null,
    );
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: "s" })?.extension,
      null,
    );
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: "10" })?.extension,
      null,
    );
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: "10001" })?.extension,
      null,
    );
    assertEquals(
      toPbxCall({ ...inboundAnswered, answered_ext: "PJSIP/102-0001" })
        ?.extension,
      null,
    );
  },
);

Deno.test("inbound answered_ext is trimmed", () => {
  assertEquals(
    toPbxCall({ ...inboundAnswered, answered_ext: " 103 " })?.extension,
    "103",
  );
});
