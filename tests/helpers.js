"use strict";
// Shared test helpers.
const fs = require("node:fs");
const path = require("node:path");
const rules = require("../src/rules");
const samples = require("../src/samples");
const { parseText, parseTime } = require("../src/parse");
const { main } = require("../src/cli");

const ROOT = path.resolve(__dirname, "..");
process.chdir(ROOT);                 // golden files hold paths relative to the repository root
const SAMPLES = path.join(ROOT, "samples");
const NOW = parseTime("2026-06-01T00:00:00Z");
const { LOC1, LOC2, item, sscc } = samples;

// An ObjectEvent at minute i; fields override the defaults (null removes a field).
function ev(i = 1, fields = {}) {
  const e = { type: "ObjectEvent", eventTime: `2026-03-02T09:${String(i).padStart(2, "0")}:00-05:00`,
    eventTimeZoneOffset: "-05:00", action: "OBSERVE", bizStep: "inspecting",
    epcList: [item(1)], bizLocation: { id: LOC1 }, ...fields };
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null));
}

function com(i, ns, fields = {}) {
  const ilmd = { "cbvmda:lotNumber": "DEMOLOT1", "cbvmda:itemExpirationDate": "2028-03-31" };
  return ev(i, { action: "ADD", bizStep: "commissioning", epcList: ns.map(item), ilmd, ...fields });
}

function agg(i, action, parent, kids, fields = {}) {
  return ev(i, { type: "AggregationEvent", action, bizStep: "packing", epcList: null,
    parentID: parent, childEPCs: kids, ...fields });
}

function findings(events, profile = "dscsa", partial = false) {
  const [evs, probs] = parseText(JSON.stringify(samples.documentOf(events)), "t.json");
  return rules.check(evs, probs.map((p) => ["t.json", p]), profile, NOW, partial);
}

function fired(events, profile = "dscsa", partial = false) {
  return new Set(findings(events, profile, partial).map((f) => f.rule));
}

function readSample(name) {
  return fs.readFileSync(path.join(SAMPLES, name), "utf8");
}

function goodEvents() {
  return ["good-2.0.json", "good-receive-1.2.xml"].flatMap((n) => parseText(readSample(n), n)[0]);
}

// Run the CLI; return { code, out, err }.
function run(...argv) {
  let out = "";
  let err = "";
  const code = main(argv, { print: (t) => { out += t + "\n"; }, error: (t) => { err += t + "\n"; } });
  return { code, out, err };
}

module.exports = { ROOT, SAMPLES, NOW, LOC1, LOC2, item, sscc, ev, com, agg, findings, fired,
  readSample, goodEvents, run };
