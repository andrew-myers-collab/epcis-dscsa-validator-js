"use strict";
// Build the synthetic sample files. All identifiers use GS1 prefix 952 (for examples only).
const { checkDigit } = require("./ids");
const { dumps } = require("./pyjson");

const LOC1 = "urn:epc:id:sgln:9520000.00001.0";
const LOC2 = "urn:epc:id:sgln:9520000.00002.0";
const OWNER1 = "urn:epc:id:pgln:9520000.00001";
const OWNER2 = "urn:epc:id:pgln:9520000.00002";
const PO = "urn:epcglobal:cbv:bt:DEMO:PO-1001";
const ASN = "urn:epcglobal:cbv:bt:DEMO:ASN-1001";
const CONTEXT = ["https://ref.gs1.org/standards/epcis/epcis-context.jsonld"];

const pad = (n, w) => String(n).padStart(w, "0");
const item = (n) => `urn:epc:id:sgtin:9520000.012345.DEMO${pad(n, 4)}`;
const sscc = (n) => `urn:epc:id:sscc:9520000.${pad(n, 10)}`;

function event(type, eventTime, fields = {}, eventTimeZoneOffset = "-05:00") {
  return { type, eventTime, eventTimeZoneOffset, ...fields };
}

function documentOf(events) {
  return { "@context": CONTEXT, type: "EPCISDocument", schemaVersion: "2.0",
    creationDate: "2026-03-02T10:00:00Z", epcisBody: { eventList: events } };
}

function shipFields({ sources = true, docs = true } = {}) {
  const f = { bizStep: "https://ref.gs1.org/cbv/BizStep-shipping", disposition: "in_transit",
    bizLocation: { id: LOC1 } };
  if (docs) {
    f.bizTransactionList = [{ type: "po", bizTransaction: PO }, { type: "desadv", bizTransaction: ASN }];
  }
  if (sources) {
    f.sourceList = [{ type: "owning_party", source: OWNER1 }, { type: "location", source: LOC1 }];
  }
  f.destinationList = [{ type: "owning_party", destination: OWNER2 }, { type: "location", destination: LOC2 }];
  return f;
}

function goodJson() {
  const evs = [];
  for (let n = 1; n <= 12; n++) {
    evs.push(event("ObjectEvent", `2026-03-02T09:${pad(n, 2)}:00-05:00`, {
      action: "ADD", bizStep: "commissioning", disposition: "active", epcList: [item(n)],
      eventID: `urn:uuid:00000000-0000-4000-8000-${pad(n, 12)}`,
      readPoint: { id: LOC1 }, bizLocation: { id: LOC1 },
      ilmd: { "cbvmda:lotNumber": n <= 6 ? "DEMOLOT1" : "DEMOLOT2", "cbvmda:itemExpirationDate": "2028-03-31" },
    }));
  }
  for (const [num, first, minute] of [[1, 1, 20], [2, 7, 21]]) {
    evs.push(event("AggregationEvent", `2026-03-02T09:${minute}:00-05:00`, {
      action: "ADD", bizStep: "packing", disposition: "container_closed", parentID: sscc(num),
      childEPCs: [0, 1, 2, 3, 4, 5].map((i) => item(first + i)), bizLocation: { id: LOC1 },
    }));
  }
  evs.push(event("AggregationEvent", "2026-03-02T09:25:00-05:00", {
    action: "ADD", bizStep: "packing", disposition: "container_closed", parentID: sscc(100),
    childEPCs: [sscc(1), sscc(2)], bizLocation: { id: LOC1 },
  }));
  evs.push(event("ObjectEvent", "2026-03-02T10:00:00-05:00", {
    recordTime: "2026-03-02T15:20:00Z", action: "OBSERVE", epcList: [sscc(100)], ...shipFields(),
  }));
  return dumps(documentOf(evs));
}

const GOOD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<epcis:EPCISDocument xmlns:epcis="urn:epcglobal:epcis:xsd:1" schemaVersion="1.2"
    creationDate="2026-03-04T09:00:00Z">
 <EPCISBody>
  <EventList>
   <ObjectEvent>
    <eventTime>2026-03-04T08:00:00-06:00</eventTime>
    <eventTimeZoneOffset>-06:00</eventTimeZoneOffset>
    <baseExtension><eventID>urn:uuid:00000000-0000-4000-8000-000000000017</eventID></baseExtension>
    <epcList><epc>${sscc(100)}</epc></epcList>
    <action>OBSERVE</action>
    <bizStep>urn:epcglobal:cbv:bizstep:receiving</bizStep>
    <disposition>urn:epcglobal:cbv:disp:in_progress</disposition>
    <readPoint><id>${LOC2}</id></readPoint>
    <bizLocation><id>${LOC2}</id></bizLocation>
    <bizTransactionList>
     <bizTransaction type="urn:epcglobal:cbv:btt:po">${PO}</bizTransaction>
    </bizTransactionList>
    <extension>
     <sourceList><source type="urn:epcglobal:cbv:sdt:owning_party">${OWNER1}</source></sourceList>
     <destinationList><destination type="urn:epcglobal:cbv:sdt:owning_party">${OWNER2}</destination></destinationList>
    </extension>
   </ObjectEvent>
   <AggregationEvent>
    <eventTime>2026-03-04T08:30:00-06:00</eventTime>
    <eventTimeZoneOffset>-06:00</eventTimeZoneOffset>
    <parentID>${sscc(100)}</parentID>
    <childEPCs/>
    <action>DELETE</action>
    <bizStep>urn:epcglobal:cbv:bizstep:unpacking</bizStep>
    <bizLocation><id>${LOC2}</id></bizLocation>
   </AggregationEvent>
   <ObjectEvent>
    <eventTime>2026-03-04T09:00:00-06:00</eventTime>
    <eventTimeZoneOffset>-06:00</eventTimeZoneOffset>
    <epcList><epc>${sscc(1)}</epc><epc>${sscc(2)}</epc></epcList>
    <action>OBSERVE</action>
    <bizStep>urn:epcglobal:cbv:bizstep:storing</bizStep>
    <disposition>urn:epcglobal:cbv:disp:sellable_not_accessible</disposition>
    <bizLocation><id>${LOC2}</id></bizLocation>
   </ObjectEvent>
  </EventList>
 </EPCISBody>
</epcis:EPCISDocument>
`;

// One planted problem per event; tests/samples.test.js holds the expected table.
function badJson() {
  const gtin = "0952000012345";
  const wrong = (Number(checkDigit(gtin)) + 1) % 10;
  const lot = { "cbvmda:lotNumber": "DEMOLOT9", "cbvmda:itemExpirationDate": "2028-03-31" };
  const here = { bizLocation: { id: LOC1 } };
  const obj = (step, epcs, action = "OBSERVE", f = {}) =>
    Object.assign({ type: "ObjectEvent", action, bizStep: step, epcList: epcs, ...here }, f);
  const agg = (action, parent, kids, step = "packing") =>
    ({ type: "AggregationEvent", action, bizStep: step, parentID: parent, childEPCs: kids, ...here });

  const rows = [
    obj("commissioning", [1, 2, 3, 4].map(item), "ADD", { ilmd: lot }),            // 1
    agg("ADD", sscc(1), [item(1), item(3)]),                                      // 2
    agg("ADD", sscc(2), [item(2)]),                                               // 3
    agg("ADD", sscc(2), [item(3)]),                                               // 4 AGG001
    agg("DELETE", sscc(2), [item(1)], "unpacking"),                               // 5 AGG002
    agg("ADD", sscc(3), [sscc(3)]),                                               // 6 AGG003
    obj("commissioning", [item(1)], "ADD", { ilmd: lot }),                        // 7 ORD002
    obj("inspecting", [item(99)]),                                                // 8 ORD001
    obj("commissioning", [item(5)], "ADD", { ilmd: { "cbvmda:lotNumber": "DEMOLOT9" } }),  // 9 DSC001
    obj("decommissioning", [item(5)]),                                            // 10
    obj("inspecting", [item(5)]),                                                 // 11 ORD003
    obj("decommissioning", [sscc(1)]),                                            // 12 AGG006
    obj("inspecting", [item(2)], "OBSERVE", { recordTime: "2026-03-02T11:00:00-05:00" }),  // 13 ORD004
    obj("inspecting", []),                                                        // 14 SCH002
    obj("inspecting", [item(4)]),                                                 // 15 SCH003
    obj("inspecting", [item(4)], "MOVE"),                                         // 16 SCH004
    obj("inspecting", ["urn:epc:id:sgtin:9520000.01234.DEMO0004"]),               // 17 ID001
    obj("inspecting", [`https://id.gs1.org/01/${gtin}${wrong}/21/DEMO0004`]),     // 18 ID002
    obj("inspecting", ["urn:epc:id:sgtin:9520000.012345.DEMO~0004"]),             // 19 ID003
    obj("inspecting", [item(4), item(4)]),                                        // 20 ID004
    obj("shipping", [item(4)], "OBSERVE", shipFields({ docs: false })),           // 21 DSC002
    obj("shipping", [item(4)], "OBSERVE", shipFields({ sources: false })),        // 22 DSC003
  ];
  // Python drops empty values (such as the empty epcList of row 14).
  const filled = (v) => !(v === null || v === "" || (Array.isArray(v) && !v.length));
  const evs = rows.map((row, i) => {
    const { type, ...rest } = row;
    const fields = Object.fromEntries(Object.entries(rest).filter(([, v]) => filled(v)));
    const ev = event(type, `2026-03-02T11:${pad(i + 1, 2)}:00-05:00`, fields);
    if (i + 1 === 15) ev.eventTime = "2026-03-02T11:15:00";
    return ev;
  });
  return dumps(documentOf(evs));
}

// Sample file name -> text.
function build() {
  return { "good-2.0.json": goodJson(), "good-receive-1.2.xml": GOOD_XML, "bad.json": badJson() };
}

module.exports = { LOC1, LOC2, item, sscc, documentOf, build };
