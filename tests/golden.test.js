"use strict";
// Each golden case holds the real output of the original Python tool (see golden/README.md).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, run } = require("./helpers");

const cases = JSON.parse(fs.readFileSync(path.join(ROOT, "golden", "cases.json"), "utf8"));

test("golden: at least 3 cases", () => {
  assert.ok(cases.length >= 3);
});

for (const c of cases) {
  test(`golden: ${c.name}`, () => {
    const want = fs.readFileSync(path.join(ROOT, c.output), "utf8").replace(/\r\n/g, "\n");
    const got = run(...c.argv);
    assert.strictEqual(got.code, c.exit);
    assert.strictEqual(got.out, want);
  });
}

test("golden: JSON findings equal the golden values field by field", () => {
  const want = JSON.parse(fs.readFileSync(path.join(ROOT, "golden", "defects-check-json.out"), "utf8"));
  const got = JSON.parse(run("check", "samples/bad.json", "--profile", "dscsa", "--now",
    "2026-06-01T00:00:00Z", "--format", "json").out);
  assert.deepStrictEqual(got, want);
  assert.deepStrictEqual(Object.keys(got), ["events", "findings", "summary"]);
});
