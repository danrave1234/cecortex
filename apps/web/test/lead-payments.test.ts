import { describe, expect, it } from "vitest";
import { balanceCents, parseLead, recordPayment, type Lead } from "../src/lib/leadDesk";

const sale = (over: Partial<Lead> = {}): Lead =>
  parseLead({
    name: "Ana",
    contact: "ana@example.invalid",
    source: "Messenger",
    stage: "Won",
    amount: "1500.00",
    currency: "PHP",
    paid: "500.00",
    ...over,
  })!;

describe("a payment the owner records by hand", () => {
  it("adds to what was collected and leaves the rest of the sale as it was", () => {
    expect(balanceCents(sale())).toBe(100000);
    const result = recordPayment(sale(), "400");
    expect(result).toMatchObject({ lead: { paid: "900.00", amount: "1500.00", name: "Ana" }, overpaidCents: 0 });
    expect(parseLead((result as { lead: Lead }).lead)).not.toBeNull();
  });

  it("accepts thousands separators and centavos, and starts from nothing collected", () => {
    expect(recordPayment(sale({ paid: undefined }), "1,000.50")).toMatchObject({ lead: { paid: "1000.50" } });
  });

  it("never records more than the sale, and says how much was over", () => {
    expect(recordPayment(sale(), "2000")).toMatchObject({ lead: { paid: "1500.00" }, overpaidCents: 100000 });
  });

  it("refuses an amount that is not money, or a sale with no amount", () => {
    for (const value of ["", "0", "-5", "abc", "12.345"]) {
      expect(recordPayment(sale(), value)).toHaveProperty("error");
    }
    expect(
      recordPayment(sale({ stage: "Offer", amount: undefined, currency: undefined, paid: undefined }), "100"),
    ).toHaveProperty("error");
    expect(balanceCents(sale({ paid: "1500.00" }))).toBe(0);
  });
});
