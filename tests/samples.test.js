"use strict";
const test = require("node:test");
const assert = require("node:assert");
const rules = require("../src/rules");
const samples = require("../src/samples");
const { load } = require("../src/parse");
const { NOW, SAMPLES, readSample } = require("./helpers");
const path = require("node:path");

// Expected findings in samples/bad.json with the dscsa profile: [event index, rule, severity].
const PLANTED = [
  [4, "AGG001", "ERROR"], [5, "AGG002", "ERROR"], [6, "AGG003", "ERROR"], [7, "ORD002", "ERROR"],
  [8, "ORD001", "ERROR"], [9, "DSC001", "ERROR"], [11, "ORD003", "ERROR"], [12, "AGG006", "WARN"],
  [13, "ORD004", "ERROR"], [14, "SCH002", "ERROR"], [15, "SCH003", "ERROR"], [16, "SCH004", "ERROR"],
  [17, "ID001", "ERROR"], [18, "ID002", "ERROR"], [19, "ID003", "ERROR"], [20, "ID004", "ERROR"],
  [21, "DSC002", "ERROR"], [22, "DSC003", "ERROR"],
];

test("the samples give the exact findings", () => {
  const good = rules.check(...load(["good-2.0.json", "good-receive-1.2.xml"].map((n) => path.join(SAMPLES, n))), "dscsa", NOW);
  assert.deepStrictEqual(good, []);
  const bad = rules.check(...load([path.join(SAMPLES, "bad.json")]), "dscsa", NOW);
  assert.deepStrictEqual(bad.map((f) => [f.index, f.rule, f.severity]), PLANTED);
});

test("the sample builder gives the committed files", () => {
  for (const [name, text] of Object.entries(samples.build())) {
    assert.strictEqual(readSample(name).replace(/\r\n/g, "\n"), text, name);
  }
});
