"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { norm, parseText, parseTime, isoUtc } = require("../src/parse");
const { readSample, run } = require("./helpers");

const XML_HEAD = '<epcis:EPCISDocument xmlns:epcis="urn:epcglobal:epcis:xsd:1" schemaVersion="1.2"><EPCISBody><EventList>';
const XML_TAIL = "</EventList></EPCISBody></epcis:EPCISDocument>";

const SAME_JSON = { type: "EPCISDocument", epcisBody: { eventList: [{
  type: "ObjectEvent", eventTime: "2026-03-02T09:00:00-05:00", eventTimeZoneOffset: "-05:00",
  action: "ADD", bizStep: "commissioning", disposition: "active",
  epcList: ["urn:epc:id:sgtin:9520000.012345.DEMO0001"],
  quantityList: [{ epcClass: "urn:epc:class:lgtin:9520000.012345.DEMOLOT1", quantity: 5 }],
  readPoint: { id: "urn:epc:id:sgln:9520000.00001.0" }, bizLocation: { id: "urn:epc:id:sgln:9520000.00001.0" },
  bizTransactionList: [{ type: "po", bizTransaction: "urn:epcglobal:cbv:bt:DEMO:PO-1" }],
  sourceList: [{ type: "owning_party", source: "urn:epc:id:pgln:9520000.00001" }],
  ilmd: { "cbvmda:lotNumber": "DEMOLOT1", "cbvmda:itemExpirationDate": "2028-03-31" } }] } };

const SAME_XML = XML_HEAD + `<ObjectEvent xmlns:cbvmda="urn:epcglobal:cbv:mda">
 <eventTime>2026-03-02T09:00:00-05:00</eventTime><eventTimeZoneOffset>-05:00</eventTimeZoneOffset>
 <epcList><epc>urn:epc:id:sgtin:9520000.012345.DEMO0001</epc></epcList><action>ADD</action>
 <bizStep>urn:epcglobal:cbv:bizstep:commissioning</bizStep><disposition>urn:epcglobal:cbv:disp:active</disposition>
 <readPoint><id>urn:epc:id:sgln:9520000.00001.0</id></readPoint>
 <bizLocation><id>urn:epc:id:sgln:9520000.00001.0</id></bizLocation>
 <bizTransactionList><bizTransaction type="urn:epcglobal:cbv:btt:po">urn:epcglobal:cbv:bt:DEMO:PO-1</bizTransaction></bizTransactionList>
 <extension>
  <quantityList><quantityElement><epcClass>urn:epc:class:lgtin:9520000.012345.DEMOLOT1</epcClass><quantity>5</quantity></quantityElement></quantityList>
  <sourceList><source type="urn:epcglobal:cbv:sdt:owning_party">urn:epc:id:pgln:9520000.00001</source></sourceList>
  <ilmd><cbvmda:lotNumber>DEMOLOT1</cbvmda:lotNumber><cbvmda:itemExpirationDate>2028-03-31</cbvmda:itemExpirationDate></ilmd>
 </extension></ObjectEvent>` + XML_TAIL;

function tempFile(name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "epcisval-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("JSON 2.0 sample", () => {
  const [evs, probs] = parseText(readSample("good-2.0.json"), "g.json");
  assert.strictEqual(evs.length, 16);
  assert.deepStrictEqual(probs, []);
  const e = evs[0];
  assert.deepStrictEqual([e.type, e.action, e.bizStep, e.index], ["ObjectEvent", "ADD", "commissioning", 1]);
  assert.strictEqual(e.ilmd.get("lotNumber"), "DEMOLOT1");
  assert.strictEqual(isoUtc(e.eventTime), "2026-03-02T14:01:00+00:00");
});

test("XML 1.2 sample with extension elements", () => {
  const [evs, probs] = parseText(readSample("good-receive-1.2.xml"), "r.xml");
  assert.strictEqual(evs.length, 3);
  assert.deepStrictEqual(probs, []);
  assert.deepStrictEqual(evs[0].sources, [["owning_party", "urn:epc:id:pgln:9520000.00001"]]);
  assert.strictEqual(evs[0].eventId, "urn:uuid:00000000-0000-4000-8000-000000000017");
  assert.strictEqual(evs[1].parent, "urn:epc:id:sscc:9520000.0000000100");
});

test("XML namespaces are matched by local name", () => {
  const xml = '<x:EPCISDocument xmlns:x="urn:other:ns" xmlns:y="urn:another"><y:EPCISBody><y:EventList>' +
    "<y:ObjectEvent><y:action>OBSERVE</y:action></y:ObjectEvent></y:EventList></y:EPCISBody></x:EPCISDocument>";
  const [evs, probs] = parseText(xml, "n.xml");
  assert.deepStrictEqual([evs[0].type, evs[0].action, probs], ["ObjectEvent", "OBSERVE", []]);
});

test("vocabulary forms", () => {
  for (const v of ["urn:epcglobal:cbv:bizstep:shipping", "https://ref.gs1.org/cbv/BizStep-shipping", "shipping"]) {
    assert.strictEqual(norm(v, "bizstep"), "shipping");
  }
  assert.strictEqual(norm("https://ref.gs1.org/cbv/Disp-in_transit", "disp"), "in_transit");
  assert.strictEqual(norm("urn:epcglobal:cbv:btt:po", "btt"), "po");
  assert.strictEqual(norm("https://ref.gs1.org/cbv/SDT-owning_party", "sdt"), "owning_party");
  assert.strictEqual(norm(5, "sdt"), null);
});

test("JSON and XML give the same event", () => {
  const a = parseText(JSON.stringify(SAME_JSON), "same")[0][0];
  const b = parseText(SAME_XML, "same")[0][0];
  assert.deepStrictEqual(a, b);
});

test("TransformationEvent inside an extension element", () => {
  const xml = XML_HEAD + "<extension><TransformationEvent><eventTime>2026-03-02T09:00:00Z</eventTime>" +
    "<inputEPCList><epc>urn:epc:id:sgtin:9520000.012345.DEMO0001</epc></inputEPCList>" +
    "<outputEPCList><epc>urn:epc:id:sgtin:9520000.012345.DEMO0002</epc></outputEPCList>" +
    "</TransformationEvent></extension>" + XML_TAIL;
  const e = parseText(xml, "t.xml")[0][0];
  assert.deepStrictEqual([e.type, e.epcs.length, e.outputs.length], ["TransformationEvent", 1, 1]);
});

test("XML entities, CDATA and comments", () => {
  const xml = XML_HEAD + "<ObjectEvent><!-- c --><action>AD<![CDATA[D]]></action><bizStep>a&amp;b&#65;</bizStep></ObjectEvent>" + XML_TAIL;
  const e = parseText(xml, "e.xml")[0][0];
  assert.deepStrictEqual([e.action, e.bizStep], ["ADD", "a&bA"]);
});

test("time forms", () => {
  assert.strictEqual(parseTime("2026-03-02T09:00:00Z"), Date.UTC(2026, 2, 2, 9));
  assert.strictEqual(parseTime("2026-03-02 09:00:00-05:00"), Date.UTC(2026, 2, 2, 14));
  assert.strictEqual(parseTime("20260302T090000+0500"), Date.UTC(2026, 2, 2, 4));
  assert.strictEqual(parseTime("2026-03-02T09:00:00.5+01:00"), Date.UTC(2026, 2, 2, 8, 0, 0, 500));
  assert.strictEqual(parseTime("2026-03-02T09:00:00"), null);   // no offset
  assert.strictEqual(parseTime("2026-02-30T09:00:00Z"), null);  // no such day
  assert.strictEqual(parseTime("yesterday"), null);
  assert.strictEqual(parseTime(null), null);
});

test("broken JSON gives exit 2", () => {
  assert.strictEqual(run("check", tempFile("broken.json", '{"type": "EPCISDocument", ')).code, 2);
});

test("broken XML gives exit 2", () => {
  assert.strictEqual(run("check", tempFile("broken.xml", "<EPCISDocument><EPCISBody>")).code, 2);
  assert.strictEqual(run("check", tempFile("mismatch.xml", "<a><b></a></b>")).code, 2);
  assert.strictEqual(run("check", tempFile("unbound.xml", "<p:a/>")).code, 2);
});
