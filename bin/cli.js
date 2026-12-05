#!/usr/bin/env node
"use strict";
const { main } = require("../src/cli");

const io = {
  print: (text) => process.stdout.write(text + "\n"),
  error: (text) => process.stderr.write(text + "\n"),
};
process.exitCode = main(process.argv.slice(2), io);
