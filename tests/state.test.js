"use strict";
const test = require("node:test");
const assert = require("node:assert");
const rules = require("../src/rules");
const samples = require("../src/samples");
const { canonical: K } = require("../src/ids");
const { parseText, parseTime } = require("../src/parse");
const { agg, com, goodEvents, item, sscc } = require("./helpers");

function state(events) {
  return rules.replay(parseText(JSON.stringify(samples.documentOf(events)), "s.json")[0]);
}

test("ADD sets the parent", () => {
  const st = state([com(1, [1, 2]), agg(2, "ADD", sscc(1), [item(1), item(2)])]);
  assert.strictEqual(st.parent.get(K(item(1))), K(sscc(1)));
  assert.deepStrictEqual(st.children.get(K(sscc(1))), new Set([K(item(1)), K(item(2))]));
});

test("DELETE with children", () => {
  const st = state([com(1, [1, 2]), agg(2, "ADD", sscc(1), [item(1), item(2)]), agg(3, "DELETE", sscc(1), [item(1)])]);
  assert.ok(!st.parent.has(K(item(1))));
  assert.strictEqual(st.parent.get(K(item(2))), K(sscc(1)));
});

test("DELETE without children clears all", () => {
  const st = state([com(1, [1, 2]), agg(2, "ADD", sscc(1), [item(1), item(2)]), agg(3, "DELETE", sscc(1), [])]);
  assert.strictEqual(st.parent.size, 0);
  assert.ok(!st.children.has(K(sscc(1))));
});

test("hierarchy at two times", () => {
  const events = goodEvents();
  const before = rules.replay(events, parseTime("2026-03-03T00:00:00Z"));
  const after = rules.replay(events, parseTime("2026-03-05T00:00:00Z"));
  assert.strictEqual(before.parent.get(K(sscc(1))), K(sscc(100)));
  assert.ok(!after.parent.has(K(sscc(1))));                        // pallet unpacked on receipt
  assert.strictEqual(after.parent.get(K(item(1))), K(sscc(1)));    // cases still hold items
  assert.strictEqual(after.location.get(K(item(1))), K(samples.LOC2));
});

test("trace marks events on a parent", () => {
  const rows = rules.trace(goodEvents(), item(1));
  assert.strictEqual(rows.length, 7);
  assert.strictEqual(rows[0][1], null);
  assert.strictEqual(rows[3][1], sscc(100));
});
