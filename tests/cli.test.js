"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const samples = require("../src/samples");
const { ROOT, SAMPLES, ev, run } = require("./helpers");

const NOW = "2026-06-01T00:00:00Z";
const GOOD = [path.join(SAMPLES, "good-2.0.json"), path.join(SAMPLES, "good-receive-1.2.xml")];

test("exit 0 on good files", () => {
  const r = run("check", ...GOOD, "--profile", "dscsa", "--now", NOW);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes("19 events, 0 ERROR, 0 WARN (profile dscsa)"));
});

test("exit 1 on bad.json, JSON output", () => {
  const r = run("check", path.join(SAMPLES, "bad.json"), "--format", "json", "--now", NOW);
  assert.strictEqual(r.code, 1);
  const data = JSON.parse(r.out);
  assert.strictEqual(data.events, 22);
  assert.deepStrictEqual(Object.keys(data.findings[0]), ["file", "index", "event_id", "rule", "severity", "message"]);
});

test("exit 2 on missing file, no file, bad --now", () => {
  assert.strictEqual(run("check", "no-such-file.json").code, 2);
  assert.strictEqual(run("check").code, 2);
  assert.strictEqual(run("check", GOOD[0], "--now", "yesterday").code, 2);
});

test("exit 2 on an empty file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "epcisval-"));
  const file = path.join(dir, "empty.json");
  fs.writeFileSync(file, "");
  assert.strictEqual(run("check", file).code, 2);
});

test("exit 2 on wrong options", () => {
  assert.strictEqual(run().code, 2);
  assert.strictEqual(run("bogus").code, 2);
  assert.strictEqual(run("check", GOOD[0], "--profile", "nope").code, 2);
  assert.strictEqual(run("check", GOOD[0], "--unknown").code, 2);
  assert.strictEqual(run("check", GOOD[0], "--now").code, 2);
  assert.strictEqual(run("check", GOOD[0], "--p", "dscsa").code, 2);   // ambiguous prefix
  assert.strictEqual(run("demo", "extra").code, 2);
  assert.strictEqual(run("trace", GOOD[0]).code, 2);                    // --epc is required
  assert.strictEqual(run("trace", GOOD[0], "--epc", "not-an-epc").code, 2);
  assert.strictEqual(run("hierarchy", GOOD[0], "--at", "soon").code, 2);
});

test("options can come before or after the files, and can be shortened", () => {
  assert.strictEqual(run("check", "--profile", "dscsa", ...GOOD, "--now", NOW).code, 0);
  const short = run("check", GOOD[0], "--prof=dscsa", "--now=" + NOW);
  assert.ok(short.out.includes("(profile dscsa)"));
  assert.strictEqual(run("--format", "json", "check", ...GOOD, "--now", NOW).out.startsWith("{"), true);
});

test("--partial turns ORD001 into WARN", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "epcisval-"));
  const file = path.join(dir, "part.json");
  fs.writeFileSync(file, JSON.stringify(samples.documentOf([ev(1)])));
  const strict = run("check", file, "--now", NOW);
  assert.strictEqual(strict.code, 1);
  assert.ok(strict.out.includes("ORD001 ERROR"));
  const partial = run("check", file, "--now", NOW, "--partial");
  assert.strictEqual(partial.code, 0);
  assert.ok(partial.out.includes("ORD001 WARN"));
});

test("sample-data writes the three sample files", () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "epcisval-")), "out");
  const r = run("sample-data", "--out", dir);
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ["bad.json", "good-2.0.json", "good-receive-1.2.xml"]);
});

test("demo exits 0 and prints the four sections", () => {
  const r = run("demo");
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out.split("\n").filter((l) => l.startsWith("== ")).length, 4);
});

test("the real command line: demo exit 0, bad file exit 1, no arguments exit 2", () => {
  const cli = path.join(ROOT, "bin", "cli.js");
  const demo = spawnSync(process.execPath, [cli, "demo"], { encoding: "utf8" });
  assert.strictEqual(demo.status, 0);
  assert.ok(demo.stdout.includes("bad.json: 22 events, 17 ERROR, 1 WARN (profile dscsa)"));
  const bad = spawnSync(process.execPath, [cli, "check", path.join(SAMPLES, "bad.json"), "--now", NOW], { encoding: "utf8" });
  assert.strictEqual(bad.status, 1);
  const none = spawnSync(process.execPath, [cli], { encoding: "utf8" });
  assert.strictEqual(none.status, 2);
  assert.ok(none.stderr.includes("error"));
});
