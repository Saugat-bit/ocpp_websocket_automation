const fs = require("fs");
const path = require("path");

const logDir = path.join(__dirname, "..", "logs");
const logFile = path.join(logDir, "ocpp-automation.log");

function log(stationId, message, data) {
  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${stationId}]`;
  const line = data === undefined
    ? `${prefix} ${message}`
    : `${prefix} ${message} ${safeStringify(data)}`;

  console.log(`[${stationId}] ${message}`);

  fs.mkdirSync(logDir, { recursive: true });
  fs.appendFileSync(logFile, `${line}\n`);
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch (error) {
    return String(value);
  }
}

module.exports = { log };
