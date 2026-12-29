import { describe, expect, it } from "vitest";
import {
  hmacHex,
  paymentMatchesInvoice,
  verifyAirwallexSignature,
} from "./airwallexWebhook.ts";

describe("Airwallex webhook verification", () => {
  it("accepts a matching signature inside the time window", async () => {
    const secret = "whsec_test";
    const timestamp = "1710000000000";
    const rawBody = '{"id":"evt_1","name":"invoice.payment.paid"}';
    const signature = await hmacHex(secret, timestamp + rawBody);
    expect(
      await verifyAirwallexSignature({
        secret,
        timestamp,
        rawBody,
        signature,
        nowMs: 1710000000000,
      }),
    ).toBe(true);
  });

  it("rejects a bad signature, a stale timestamp, and a re-serialized body", async () => {
    const secret = "whsec_test";
    const timestamp = "1710000000000";
    const rawBody = '{"b":1,"a":2}';
    const signature = await hmacHex(secret, timestamp + rawBody);
    expect(
      await verifyAirwallexSignature({
        secret,
        timestamp,
        rawBody,
        signature: "00",
        nowMs: 1710000000000,
      }),
    ).toBe(false);
    expect(
      await verifyAirwallexSignature({
        secret,
        timestamp,
        rawBody,
        signature,
        nowMs: 1710000000000 + 6 * 60 * 1000,
      }),
    ).toBe(false);
    expect(
      await verifyAirwallexSignature({
        secret,
        timestamp,
        rawBody: '{"a":2,"b":1}',
        signature,
        nowMs: 1710000000000,
      }),
    ).toBe(false);
  });

  it("accepts a paid event only when currency and amount match the stored invoice", () => {
    expect(
      paymentMatchesInvoice({
        currency: "USD",
        totalAmount: 2500.5,
        expectedCents: 250050,
        expectedCurrency: "USD",
      }),
    ).toBe(true);
    expect(
      paymentMatchesInvoice({
        currency: "EUR",
        totalAmount: 2500.5,
        expectedCents: 250050,
        expectedCurrency: "USD",
      }),
    ).toBe(false);
    expect(
      paymentMatchesInvoice({
        currency: "USD",
        totalAmount: 2500,
        expectedCents: 250050,
        expectedCurrency: "USD",
      }),
    ).toBe(false);
  });
});
