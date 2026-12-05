# Golden files

Each case in `cases.json` has a command line (`argv`, paths relative to the repository root), the exit code
of the original, and an output file. The output files are the real standard output of the original
Python tool `epcis-dscsa-validator`, run on the synthetic files in `../samples/`. The tests in
`tests/golden.test.js` run the same command lines with this port and compare the text, line by line, after
CRLF to LF normalization.

| Kind | Cases |
|---|---|
| Clean | `clean-check-json`, `clean-check-text` (good files, no finding) |
| Planted defects | `defects-check-json`, `defects-check-basic-text` (`bad.json`, one defect per rule) |
| Edge | `edge-partial-*` (`--partial`, non-ASCII serial, bad Digital Link, future event, non-object event), `edge-extension-*` (XML with extension wrappers, CDATA, entities, comments, `TransformationEvent`) |
| Other commands | `trace-*`, `hierarchy-*`, `demo` |
| Error exit codes | `error-missing-file`, `error-bad-now` (exit 2, empty standard output) |

To rebuild a case, run the original from its folder with `python -m epcisval <argv>` and write the
standard output to the file. The `--now` value in each case is fixed, so the output does not change over time.
