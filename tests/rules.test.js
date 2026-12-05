"use strict";
// Each rule fires on a small case and is silent on the good sample.
const test = require("node:test");
const assert = require("node:assert");
const rules = require("../src/rules");
const { LOC2, NOW, agg, com, ev, fired, goodEvents, item, sscc } = require("./helpers");

const GOOD = new Set(rules.check(goodEvents(), [], "dscsa", NOW).map((f) => f.rule));

function fires(rule, events, profile = "dscsa", partial = false) {
  assert.ok(fired(events, profile, partial).has(rule), `${rule} did not fire`);
  assert.ok(!GOOD.has(rule), `${rule} fired on the good sample`);
}

test("SCH001", () => fires("SCH001", [com(1, [1]), ev(2, { type: "FooEvent" })]));
test("SCH002", () => fires("SCH002", [com(1, [1]), ev(2, { eventTime: null })]));
test("SCH003", () => fires("SCH003", [com(1, [1]), ev(2, { eventTimeZoneOffset: "0500" })]));
test("SCH004", () => fires("SCH004", [com(1, [1]), ev(2, { action: "ADDED" })]));
test("SCH005", () => fires("SCH005", [com(1, [1]), ev(2, { bizStep: "urn:epcglobal:cbv:bizstep:flying" })]));
test("SCH006", () => fires("SCH006", [com(1, [1]), ev(2, { eventTimeZoneOffset: "+01:00" })]));
test("ID001", () => fires("ID001", [com(1, [1]), ev(2, { epcList: ["urn:epc:id:sscc:9520000.000000001"] })]));
test("ID002", () => fires("ID002", [com(1, [1]), ev(2, { epcList: ["https://id.gs1.org/01/09520000123450/21/DEMO0001"] })]));
test("ID003", () => fires("ID003", [com(1, [1]), ev(2, { epcList: ["urn:epc:id:sgtin:9520000.012345." + "D".repeat(21)] })]));
test("ID004", () => fires("ID004", [com(1, [1]), ev(2, { epcList: [item(1), "https://id.gs1.org/01/09520000123451/21/DEMO0001"] })]));
test("ORD001", () => fires("ORD001", [ev(1)]));
test("ORD002", () => fires("ORD002", [com(1, [1]), com(2, [1])]));
test("ORD003", () => fires("ORD003", [com(1, [1]), ev(2, { bizStep: "decommissioning" }), ev(3)]));
test("ORD004", () => fires("ORD004", [com(1, [1]), ev(2, { recordTime: "2026-03-02T09:00:00-05:00" })]));
test("ORD005", () => fires("ORD005", [com(1, [1]), ev(2, { eventTime: "2027-01-01T00:00:00-05:00" })]));
test("ORD006", () => fires("ORD006", [com(1, [1]), ev(2, { bizStep: "receiving", disposition: "in_progress" })]));
test("AGG001", () => fires("AGG001", [com(1, [1]), agg(2, "ADD", sscc(1), [item(1)]), agg(3, "ADD", sscc(2), [item(1)])]));
test("AGG002", () => fires("AGG002", [com(1, [1]), agg(2, "ADD", sscc(1), [item(1)]), agg(3, "DELETE", sscc(2), [item(1)])]));

test("AGG003", () => {
  fires("AGG003", [agg(1, "ADD", sscc(1), [sscc(1)])]);
  // A loop: case 1 in pallet 2, then pallet 2 into case 1.
  fires("AGG003", [agg(1, "ADD", sscc(2), [sscc(1)]), agg(2, "ADD", sscc(1), [sscc(2)])]);
});

test("AGG004", () => fires("AGG004", [com(1, [1]), agg(2, "ADD", sscc(1), [item(1)]), ev(3, { bizLocation: { id: LOC2 } })]));
test("AGG005", () => fires("AGG005", [agg(1, "ADD", sscc(1), [item(1)])]));
test("AGG006", () => fires("AGG006", [com(1, [1]), agg(2, "ADD", sscc(1), [item(1)]),
  ev(3, { bizStep: "destroying", epcList: [sscc(1)] })]));

test("DSC001 (and silent in the basic profile)", () => {
  fires("DSC001", [com(1, [1], { ilmd: { "cbvmda:lotNumber": "DEMOLOT1" } })]);
  assert.ok(!fired([com(1, [1], { ilmd: {} })], "basic").has("DSC001"));
});

test("DSC002", () => fires("DSC002", [com(1, [1]), ev(2, { bizStep: "shipping", disposition: "in_transit" })]));
test("DSC003", () => fires("DSC003", [com(1, [1]), ev(2, { bizStep: "shipping", disposition: "in_transit",
  bizTransactionList: [{ type: "po", bizTransaction: "urn:x:1" }] })]));
test("DSC004", () => fires("DSC004", [com(1, [1]), ev(2, { bizStep: "shipping", disposition: "active" })]));

test("DSC005", () => {
  const old = { "cbvmda:lotNumber": "DEMOLOT1", "cbvmda:itemExpirationDate": "2026-01-31" };
  fires("DSC005", [com(1, [1], { ilmd: old }), ev(2, { bizStep: "shipping", disposition: "in_transit" })]);
});

test("rules do not fire in a clean sequence", () => {
  const set = fired([com(1, [1]), agg(2, "ADD", sscc(1), [item(1)])]);
  assert.deepStrictEqual([...set].filter((r) => r !== "DSC001"), []);
});

test("--partial turns ORD001 and AGG005 into WARN", () => {
  const sev = (events, rule, partial) => rules.check(
    require("../src/parse").parseText(JSON.stringify(require("../src/samples").documentOf(events)), "t.json")[0],
    [], "basic", NOW, partial).find((f) => f.rule === rule).severity;
  assert.strictEqual(sev([ev(1)], "ORD001", false), "ERROR");
  assert.strictEqual(sev([ev(1)], "ORD001", true), "WARN");
  assert.strictEqual(sev([agg(1, "ADD", sscc(1), [item(1)])], "AGG005", true), "WARN");
});
