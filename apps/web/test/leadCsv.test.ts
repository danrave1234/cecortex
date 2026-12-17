import { describe, expect, it } from "vitest";
import { parseLeadCsv } from "../src/lib/leadCsv";

describe("local lead CSV import", () => {
  it.each([
    "Interest",
    "Product",
    "Service requested",
    "Event type",
    "Package",
    "Inquiry",
    "Product or service",
    "Property or area",
  ])("maps %s without changing the encrypted field name", (header) => {
    expect(
      parseLeadCsv("Full Name,Email,Campaign Name," + header + "\nAna,a@example.test,June,Buffet").rows[0],
    ).toMatchObject({ property: "Buffet", source: "Other" });
  });
  it("retains opt-outs, follow-up notes and neutral stages on import", () => {
    const csv =
      "Name,Email,Stage,Next step,Do not contact\nAna,a@example.test,Appointment,Confirm 60 guests,no\nJo,j@example.test,New,,yes";
    expect(parseLeadCsv(csv).rows).toMatchObject([
      { stage: "Viewing", notes: "Confirm 60 guests" },
      { stage: "Do not contact" },
    ]);
  });
  it("matches panel labels, prioritizes opt-outs and skips unknown stages", () => {
    const csv =
      "Name,Phone email or handle,Event or service,Stage,Status,Follow-up date,Campaign ID\nAna,a,Buffet,Proposal,,2026-12-15,001\nJo,j,Lunch,New,Unsubscribed,,002\nLee,l,Buffet,Unknown,,,003";
    const result = parseLeadCsv(csv);
    expect(result.rows).toMatchObject([
      { contact: "a", property: "Buffet", stage: "Offer", next: "2026-12-15", source: "Other" },
      { stage: "Do not contact" },
    ]);
    expect(result.skipped).toBe(1);
  });
  it("reads Facebook exports without converting identifiers, numbers or quoted amounts", () => {
    const text =
      "\uFEFFid,created_time,ad_id,campaign_name,full_name,phone_number,email,property_interest,budget_range\r\n" +
      'l:000123,2026-12-01,ad:1,"Homes, ""South""","Cruz, Ana",+6300123,ana@example.test,Lot 2,"₱1,200,000"\r\n';
    expect(parseLeadCsv(text)).toEqual({
      rows: [
        {
          name: "Cruz, Ana",
          source: "Facebook Ads",
          campaign: 'Homes, "South"',
          property: "Lot 2",
          budget: "₱1,200,000",
          contact: "+6300123 / ana@example.test",
          externalId: "l:000123",
        },
      ],
      skipped: 0,
    });
  });

  it("falls back to populated aliases and honors a spreadsheet separator directive", () => {
    const text =
      "\uFEFFsep=;\r\nfull_name;name;phone_number;mobile;source;channel;externalId\r\n;Lee;;001;;Instagram;007";
    expect(parseLeadCsv(text).rows[0]).toMatchObject({
      name: "Lee",
      contact: "001",
      source: "Instagram",
      externalId: "007",
    });
  });

  it("keeps generic TSV source and escaped quotes without interpreting cell values", () => {
    const text = 'Name\tPlatform\tProperty\tBudget\n"A ""B"""\tInstagram\t=1+2\t"1,000"';
    expect(parseLeadCsv(text).rows[0]).toMatchObject({
      name: 'A "B"',
      source: "Instagram",
      property: "=1+2",
      budget: "1,000",
    });
  });

  it("handles quoted TSV with mixed case, split names, custom source and multiline cells", () => {
    const text =
      "First Name\tLast-Name\tSource\tProject\tLead ID\tE-mail\r\n" +
      '  Jo \tLi\tTikTok\t"Central\tPark\nTower"\t0009\tjo@example.test';
    expect(parseLeadCsv(text).rows).toEqual([
      {
        name: "Jo Li",
        source: "TikTok",
        campaign: "",
        property: "Central\tPark\nTower",
        budget: "",
        contact: "jo@example.test",
        externalId: "0009",
      },
    ]);
  });

  it("handles semicolons, quoted delimiters and generic social headers", () => {
    const text =
      '\n"Customer Name";"Contact Number";Campaign;Listing;Price Range;External ID\r' +
      '"Mia; Lee";00123;"A, B";"Studio, 2";2M;0004';
    expect(parseLeadCsv(text).rows[0]).toEqual({
      name: "Mia; Lee",
      source: "Other",
      contact: "00123",
      campaign: "A, B",
      property: "Studio, 2",
      budget: "2M",
      externalId: "0004",
    });
  });

  it("keeps explicit sources and uses email when a phone is missing", () => {
    const result = parseLeadCsv(
      "form_id,full_name,email,phone_number,lead_source\n1,A,a@example.test,,Referral\n2,B,b@example.test,,",
    );
    expect(result.rows.map((row) => [row.source, row.contact])).toEqual([
      ["Referral", "a@example.test"],
      ["Facebook Ads", "b@example.test"],
    ]);
  });

  it("ignores blank lines, skips unusable or shifted rows and retains contact-only leads", () => {
    const result = parseLeadCsv("name,contact,campaign\n\n,,paid\n,handle,organic\nA,,ok,extra\nB\n");
    expect(result.skipped).toBe(2);
    expect(result.rows.map((row) => row.name)).toEqual(["", "B"]);
    expect(result.rows[0]?.contact).toBe("handle");
  });

  it("caps accepted leads, counting overflow and invalid records separately from blank lines", () => {
    const lines = Array.from({ length: 103 }, (_, i) => "Lead " + i + ",");
    const result = parseLeadCsv(["name,source", ",unknown", ...lines, ""].join("\n"));
    expect(result.rows).toHaveLength(100);
    expect(result.rows[99]?.name).toBe("Lead 99");
    expect(result.skipped).toBe(4);
  });

  it.each(["", " \r\n", "id,source,budget\n1,x,20", "Zoe,zoe@example.test", "name,name\nA,B"])(
    "rejects an unusable header without echoing the input",
    (text) => {
      expect(() => parseLeadCsv(text)).toThrow(/header/i);
      expect(() => parseLeadCsv(text)).not.toThrow(/zoe@example/);
    },
  );
  it("rejects malformed quotes, binary content, oversized text and excessive column counts", () => {
    expect(() => parseLeadCsv('name,email\n"Al,x')).toThrow(/quote/i);
    expect(() => parseLeadCsv("name,email\nA\u0000,B")).toThrow(/text|encoding/i);
    expect(() => parseLeadCsv("name\n" + "X".repeat(1_000_001))).toThrow(/large|limit/i);
    expect(() => parseLeadCsv("name," + "x,".repeat(300))).toThrow(/columns/i);
  });
});
