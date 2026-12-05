# epcis-dscsa-validator-js

[![ci](https://github.com/andrew-myers-collab/epcis-dscsa-validator-js/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/epcis-dscsa-validator-js/actions/workflows/ci.yml)

JavaScript (Node 22, no dependencies) port of `epcis-dscsa-validator`, a checker for GS1 EPCIS event files
in pharma serialization. A file can be well-formed and still be wrong: an identifier with a bad structure, an
item shipped before it was commissioned, a case packed into two pallets. This tool reads EPCIS 2.0
JSON/JSON-LD and EPCIS 1.2 XML files, checks structure, identifiers, event order and aggregation
consistency, and with `--profile dscsa` checks the fields that public DSCSA guidance maps to EPCIS. It has the
same rules, rule IDs, messages, options and exit codes as the original, and the same results on the same data,
so that the two implementations can be compared. It makes no network calls.

## Quick start

```
node bin/cli.js demo
node bin/cli.js check samples/good-2.0.json samples/good-receive-1.2.xml --profile dscsa
node bin/cli.js check samples/bad.json --profile dscsa --now 2026-06-01T00:00:00Z
node bin/cli.js trace samples/good-2.0.json samples/good-receive-1.2.xml --epc urn:epc:id:sgtin:9520000.012345.DEMO0001
node bin/cli.js hierarchy samples/good-2.0.json --at 2026-03-02T15:00:00Z
node --test
```

`npm run demo` and `npm test` do the same. Commands: `check FILE... [--profile basic|dscsa] [--now ISO8601] [--partial]`,
`trace FILE... --epc URI`, `hierarchy FILE... --at ISO8601`, `sample-data --out DIR`, `demo`. Global option:
`--format text|json`. Files given together are merged into one event list. `--partial` turns ORD001 and AGG005
into WARN, for a file that does not hold the commissioning events.

Exit codes: 0 = no ERROR; 1 = one or more ERROR; 2 = usage error, unreadable file, or not JSON/XML.
The demo exits 0.

## Sample output (real)

From `node bin/cli.js demo` (shortened):

```
== check good files (profile dscsa)
good-2.0.json + good-receive-1.2.xml: 19 events, 0 ERROR, 0 WARN (profile dscsa)

== check bad.json (profile dscsa): one planted problem per rule
bad.json#4: AGG001 ERROR child urn:epc:id:sgtin:9520000.012345.DEMO0003 is already in urn:epc:id:sscc:9520000.0000000001
bad.json#5: AGG002 ERROR DELETE names child urn:epc:id:sgtin:9520000.012345.DEMO0001, which is not in urn:epc:id:sscc:9520000.0000000002
bad.json#6: AGG003 ERROR parent urn:epc:id:sscc:9520000.0000000003 is also a child
bad.json#7: ORD002 ERROR urn:epc:id:sgtin:9520000.012345.DEMO0001 is commissioned twice
...
bad.json#18: ID002 ERROR https://id.gs1.org/01/09520000123452/21/DEMO0004: check digit of 09520000123452 is wrong, expected 1
...
bad.json: 22 events, 17 ERROR, 1 WARN (profile dscsa)

== trace urn:epc:id:sgtin:9520000.012345.DEMO0001
2026-03-02T09:01:00-05:00  commissioning  ADD  active  urn:epc:id:sgln:9520000.00001.0
2026-03-02T09:20:00-05:00  packing  ADD  container_closed  urn:epc:id:sgln:9520000.00001.0
2026-03-02T09:25:00-05:00  packing  ADD  container_closed  urn:epc:id:sgln:9520000.00001.0  (via parent urn:epc:id:sscc:9520000.0000000001)
...
```

Text line format: `<file>#<event index>: <RULE> <SEVERITY> <message>` (index is 1-based in file order; index 0 is
the document). JSON format: `{"events": N, "findings": [{"file", "index", "event_id", "rule", "severity", "message"}], "summary": {...}}`.

## Supported inputs

- EPCIS 2.0 JSON / JSON-LD: `type: EPCISDocument`, `epcisBody.eventList`. The `@context` is not fetched or expanded;
  keys are read by name, and `prefix:name` keys in `ilmd` are read by local name.
- EPCIS 1.2 XML: `EPCISDocument/EPCISBody/EventList/*`. Namespaces are matched by local name. Content of
  `extension` and `baseExtension` elements is read as if it were direct content.
- Event types: ObjectEvent, AggregationEvent, TransactionEvent, TransformationEvent.
- Vocabulary values in three forms are made the same: `urn:epcglobal:cbv:bizstep:shipping`,
  `https://ref.gs1.org/cbv/BizStep-shipping`, `shipping` (also for `disp`, `btt`, `sdt`).

Not read: EPCIS 1.1 or older, query and capture interfaces, sensor data, certificate and signature data,
user extension fields, master data (product names, NDCs), and the JSON-LD context.

## Rules

The rule set is the same as in the original. Each ID keeps its condition and message text.

| ID | Sev | Fires when |
|---|---|---|
| SCH001 | ERROR | No document type, no event list, or an unknown event type |
| SCH002 | ERROR | Missing `eventTime` or `eventTimeZoneOffset`; missing `action` (not TransformationEvent); ObjectEvent with no EPCs and no quantities; AggregationEvent ADD/DELETE with no `parentID` |
| SCH003 | ERROR | `eventTime`/`recordTime` not ISO 8601 with offset; `eventTimeZoneOffset` not `[+-]hh:mm` |
| SCH004 | ERROR | `action` not ADD, OBSERVE or DELETE |
| SCH005 | WARN | `bizStep` or `disposition` in CBV form but not in the built-in CBV 2.0 subset |
| SCH006 | WARN | `eventTimeZoneOffset` differs from the offset in `eventTime` |
| ID001 | ERROR | EPC or class URI structure wrong (message names the part) |
| ID002 | ERROR | Digital Link check digit wrong (message gives the expected digit) |
| ID003 | ERROR | Serial or lot outside set 82 or longer than 20 |
| ID004 | ERROR | Same key twice in one event list |
| ORD001 | ERROR | Event on an sgtin before its commissioning (sscc exempt) |
| ORD002 | ERROR | Key commissioned twice |
| ORD003 | ERROR | Event on a key after `decommissioning` or `destroying` |
| ORD004 | ERROR | `recordTime` earlier than `eventTime` |
| ORD005 | ERROR | `eventTime` later than `--now` (default: system time) |
| ORD006 | WARN | `receiving` of a key with no earlier `shipping` of it or of a parent |
| AGG001 | ERROR | ADD of a child that already has a different parent |
| AGG002 | ERROR | DELETE (or OBSERVE) names a child whose parent is not this parent |
| AGG003 | ERROR | Parent equals a child, or a loop in the parent chain |
| AGG004 | WARN | Event on a packed child at a location different from its parent's location |
| AGG005 | ERROR | sgtin child not commissioned when packed (sscc exempt) |
| AGG006 | WARN | `decommissioning` or `destroying` of a parent that still has children |
| DSC001 | ERROR | (dscsa) commissioning of an sgtin without `lotNumber` or `itemExpirationDate` in ILMD |
| DSC002 | ERROR | (dscsa) `shipping` with no business transaction of type `po`, `inv` or `desadv` |
| DSC003 | ERROR | (dscsa) `shipping` with no `owning_party` source or destination |
| DSC004 | WARN | (dscsa) `shipping` not `in_transit`; `receiving` not `in_progress` |
| DSC005 | WARN | (dscsa) shipped sgtin whose ILMD expiry date is before the shipping date |

Findings sort by file, event index, rule. Each EPC is turned into a canonical key, so the EPC URI and the
GS1 Digital Link form of one item compare equal. Serials and lots: 1 to 20 characters from GS1 character
set 82, after `%` escapes are decoded. Check digit: weights 3,1,3,... from the right over the digits before
the check digit; `(10 - sum mod 10) mod 10`.

## Aggregation state model

All events from all files are sorted by `eventTime` (UTC), then file order. The tool keeps state per
canonical key: commissioned, decommissioned, parent, location (last `bizLocation`), shipped. ADD sets the
parent of each child. DELETE with children clears those children; DELETE with no children clears all children
of the parent. OBSERVE checks the children against the state and changes nothing. An event on a parent moves
all its children (and their children) to the event location.

## DSCSA profile

`--profile dscsa` adds DSC001-DSC005. These check that the EPCIS fields which the GS1 US implementation
guideline maps to DSCSA data exist and have the expected values. It does not check: the transaction
information, transaction history or transaction statement content; NDC or product master data; trading
partner authorization; verification or saleable returns; certificates; or any legal requirement.

## Design notes

- `src/ids.js`: identifier parsing and canonical keys. `src/parse.js`: JSON and XML to one `Event` form, and
  ISO 8601 time. `src/xml.js`: a small XML reader (the original uses a library; Node has none built in).
  `src/rules.js`: the checks and the state replay (a `State` class). `src/cli.js`: commands and an argument
  reader that follows the rules of the Python argparse setup. `src/samples.js`: builds the sample files.
  `src/pyjson.js`: JSON text in the layout of Python `json.dumps(indent=1)`.
- Times are kept as milliseconds since the epoch. Sets and maps replace Python sets and dicts. Events carry
  camelCase fields; the JSON report keeps the snake_case keys and key order of the original.
- Test strategy: `golden/` holds output from the original; the tests compare it line by line. During
  development the port was also compared with the original on 120 random edits of the sample files (240
  command runs, no difference). That script is not part of the repository.

## Differences from the original

- Language and layout: JavaScript (CommonJS, Node 20 or newer, no dependency) instead of Python. The command
  is `node bin/cli.js ...` instead of `python -m epcisval ...`.
- XML reader: a small reader in `src/xml.js` replaces `xml.etree`. It does not read DTD entity
  definitions, and its error text differs. A malformed file gives exit 2 in both.
- Time parsing: the original uses Python `datetime.fromisoformat`. The port accepts the extended and basic
  forms with `Z` or a numeric offset, any one separator character, a fraction, and hour 24. It does not accept
  ISO week dates or a space before the offset. Times have millisecond precision (the original has
  microseconds), so digits after the third fraction digit are ignored.
- Numbers in `ilmd` are written with JavaScript rules (`5.0` becomes `5`); the original prints `5.0`.
- Messages of the argument reader (usage errors on standard error) differ from the Python text. The exit
  code 2 is the same, and `-h` prints one usage line.
- No rule is left out. Left out: the HTML, SVG and web outputs (the original has none), and the Python
  unit test files (replaced by the tests in `tests/`).

## Limits

- Structural checks, not schema validation. The checks are written in code; there is no XSD or JSON Schema step.
- Unknown fields are ignored. EPC forms other than sgtin, sscc, sgln, pgln and lgtin (for example giai, or
  `urn:epc:idpat:` quantity classes) are reported as ID001 in EPC lists and not checked in other fields.
- Location and parent state comes only from the files given. Use `--partial` when the commissioning events
  are in another file.
- The DSCSA profile checks presence and simple values only.

## No compliance claim

This tool does not show or make a file compliant with DSCSA or with any GS1 standard. A clean result means only
that the checks listed above found no problem. A person must review the files and the trading partner
agreements.

## References

- GS1 EPCIS Standard 2.0.1 and GS1 Core Business Vocabulary (CBV) 2.0.0 (listed on ref.gs1.org); also
  ISO/IEC 19987:2024 and ISO/IEC 19988:2024.
- GS1 EPCIS 1.2 (XML form) and GS1 EPC Tag Data Standard (URI forms): editions not verified.
- GS1 General Specifications Release 26.0 (January 2026): check digit, character set 82.
- GS1 Style Guide Release 5.5 (November 2024): GS1 prefix 952 for examples.
- GS1 Digital Link URI Syntax: edition not verified.
- GS1 US Implementation Guideline "Applying GS1 Standards for DSCSA and Traceability", Release 1.3 (2023, per
  secondary sources; not verified): source of the DSCSA profile field mapping.
- FD&C Act section 582 (21 U.S.C. 360eee-1), DSCSA. Background only.

## Synthetic data

All data is synthetic. All identifiers use GS1 prefix 952, which GS1 reserves for demonstrations and
examples, with company prefix `9520000`; serials start with `DEMO`. `samples/` holds `good-2.0.json`,
`good-receive-1.2.xml`, `bad.json` (one planted problem per rule), and two edge files for the golden cases,
`edge-partial.json` and `edge-extension.xml`. Rebuild the first three with `node bin/cli.js sample-data --out samples`.

## License

MIT. See `LICENSE`.
