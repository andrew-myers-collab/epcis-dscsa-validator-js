"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { IdError, canonical, checkDigit } = require("../src/ids");

function ruleOf(uri) {
  try {
    canonical(uri);
  } catch (e) {
    assert.ok(e instanceof IdError);
    return e.rule;
  }
  return assert.fail(`no error for ${uri}`);
}

test("check digit worked by hand", () => {
  assert.strictEqual(checkDigit("0952000012345"), "1");
  assert.strictEqual(checkDigit("09520000000000001"), "1");
});

test("sgtin good", () => {
  assert.strictEqual(canonical("urn:epc:id:sgtin:9520000.012345.DEMO0001"), "sgtin:09520000123451:DEMO0001");
});

test("sgtin bad digit count", () => {
  assert.strictEqual(ruleOf("urn:epc:id:sgtin:9520000.01234.DEMO0001"), "ID001");
  assert.strictEqual(ruleOf("urn:epc:id:sgtin:95200.0123456.DEMO0001"), "ID001");
});

test("sscc good and bad", () => {
  assert.strictEqual(canonical("urn:epc:id:sscc:9520000.0000000001"), "sscc:095200000000000011");
  assert.strictEqual(ruleOf("urn:epc:id:sscc:9520000.000000001"), "ID001");
});

test("sgln, pgln and lgtin", () => {
  assert.strictEqual(canonical("urn:epc:id:sgln:9520000.00001.0"), "sgln:9520000000011:0");
  assert.strictEqual(canonical("urn:epc:id:pgln:9520000.00001"), "pgln:9520000000011");
  assert.strictEqual(canonical("urn:epc:class:lgtin:9520000.012345.DEMOLOT1"), "lgtin:09520000123451:DEMOLOT1");
  assert.strictEqual(ruleOf("urn:epc:id:pgln:9520000.0001"), "ID001");
  assert.strictEqual(ruleOf("urn:epc:id:giai:9520000.1"), "ID001");
});

test("Digital Link forms", () => {
  assert.strictEqual(canonical("https://id.gs1.org/00/095200000000000011"), "sscc:095200000000000011");
  assert.strictEqual(canonical("https://id.gs1.org/414/9520000000011"), "sgln:9520000000011:0");
  assert.strictEqual(canonical("https://id.gs1.org/01/09520000123451/10/DEMOLOT1"), "lgtin:09520000123451:DEMOLOT1");
  assert.strictEqual(canonical("https://id.gs1.org/01/09520000123451"), "gtin:09520000123451");
  assert.strictEqual(ruleOf("https://id.gs1.org/01/0952000012345/21/X"), "ID001");
});

test("Digital Link check digit names the expected digit", () => {
  assert.throws(() => canonical("https://id.gs1.org/01/09520000123452/21/DEMO0001"),
    (e) => e.rule === "ID002" && e.message.includes("expected 1"));
});

test("percent decoding", () => {
  assert.strictEqual(canonical("urn:epc:id:sgtin:9520000.012345.DEMO%2F1"), "sgtin:09520000123451:DEMO/1");
  assert.strictEqual(canonical("https://id.gs1.org/01/09520000123451/21/DEMO%2F1"), "sgtin:09520000123451:DEMO/1");
});

test("serial set 82 and length", () => {
  assert.strictEqual(ruleOf("urn:epc:id:sgtin:9520000.012345.DEMO~1"), "ID003");
  assert.strictEqual(ruleOf("urn:epc:id:sgtin:9520000.012345." + "D".repeat(21)), "ID003");
  assert.strictEqual(ruleOf("https://id.gs1.org/01/09520000123451/10/" + "L".repeat(21)), "ID003");
});

test("both forms give the same key", () => {
  assert.strictEqual(canonical("urn:epc:id:sgtin:9520000.012345.DEMO0001"),
    canonical("https://id.gs1.org/01/09520000123451/21/DEMO0001"));
  assert.strictEqual(canonical("urn:epc:id:sscc:9520000.0000000001"),
    canonical("https://id.gs1.org/00/095200000000000011"));
});
