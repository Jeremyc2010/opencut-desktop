/**
 * Minimal KEY=VALUE reader for desktop.env, shared by main.cjs (runtime) and
 * scripts/package.cjs (web build) so the values have exactly one source.
 */
const fs = require("node:fs");
const path = require("node:path");

const ENV_FILE = path.join(__dirname, "desktop.env");

function readDesktopEnv() {
  const values = {};

  if (!fs.existsSync(ENV_FILE)) return values;

  for (const rawLine of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separator = line.indexOf("=");
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    values[key] = value;
  }

  return values;
}

module.exports = { readDesktopEnv, ENV_FILE };
