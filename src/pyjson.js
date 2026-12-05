"use strict";
// JSON text like Python json.dumps(obj, indent=1): same layout, non-ASCII escaped as \uXXXX.

function dumps(value) {
  return JSON.stringify(value, null, 1)
    .replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

module.exports = { dumps };
