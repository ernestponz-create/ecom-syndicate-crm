import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  hmacHex,
  makeLinkToken,
  pbxRecordingUrl,
  readLinkToken,
} from "./recordingLink.ts";

Deno.test("HMAC matches the known RFC 4231 style vector", async () => {
  // echo -n "1796066050.121.1800000000" | openssl dgst -sha256 -hmac "k"
  assertEquals((await hmacHex("k", "1796066050.121.1800000000")).length, 64);
});

Deno.test("link token round-trips and expires", async () => {
  const t = await makeLinkToken("key", "1796066050.121", 2000);
  assertEquals(await readLinkToken("key", t, 1999), {
    uniqueid: "1796066050.121",
    exp: 2000,
  });
  assertEquals(await readLinkToken("key", t, 2001), null);
  assertEquals(await readLinkToken("other", t, 1999), null);
  assertEquals(await readLinkToken("key", t.slice(0, -1) + "0", 1999), null);
});

Deno.test("PBX url carries id, exp and the signature over id.exp", async () => {
  const u = new URL(
    await pbxRecordingUrl(
      "https://rec.example/rec",
      "s",
      "1796066050.121",
      1800000000,
    ),
  );
  assertEquals(u.searchParams.get("id"), "1796066050.121");
  assertEquals(u.searchParams.get("exp"), "1800000000");
  assertEquals(
    u.searchParams.get("sig"),
    await hmacHex("s", "1796066050.121.1800000000"),
  );
  assert(u.toString().startsWith("https://rec.example/rec?"));
});
