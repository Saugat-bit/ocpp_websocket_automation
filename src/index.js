require("dotenv").config();

const readline = require("readline/promises");
const { stdin: input, stdout: output } = require("process");
const { stations } = require("./config/stations");
const { StationClient } = require("./ocpp/stationClient");
const { log } = require("./utils/logger");

const baseWsUrl = process.env.BASE_WS_URL || "wss://citrineos-local.yatrimotorcycle.com:4005/ocpp/1.6/tenant1";
const password = process.env.PASSWORD || "Yatri@1234567890";

function getSelectedStations() {
  const stationIds = (process.env.STATION_IDS || "")
    .split(",")
    .map((stationId) => stationId.trim())
    .filter(Boolean);

  if (stationIds.length === 0) {
    return stations;
  }

  const allowedStationIds = new Set(stationIds);
  return stations.filter((station) => allowedStationIds.has(station.stationId));
}

async function askForIterations() {
  const defaultIterations = Math.max(1, Number(process.env.ITERATIONS || 1));
  const rl = readline.createInterface({ input, output });

  try {
    const answer = await rl.question(`Number of iterations per station [${defaultIterations}]: `);
    const trimmed = answer.trim();

    if (!trimmed) {
      return defaultIterations;
    }

    const iterations = Number(trimmed);

    if (!Number.isInteger(iterations) || iterations < 1) {
      console.log(`Invalid iteration count. Using default: ${defaultIterations}`);
      return defaultIterations;
    }

    return iterations;
  } finally {
    rl.close();
  }
}

async function start() {
  const iterations = await askForIterations();
  const selectedStations = getSelectedStations();
  const connectStaggerMs = Math.max(0, Number(process.env.STATION_CONNECT_STAGGER_MS || 0));

  log("SYSTEM", `Starting ${selectedStations.length} OCPP station simulations with ${iterations} iteration(s) each`);

  const clients = selectedStations.map((station) => {
    const client = new StationClient({
      stationId: station.stationId,
      connectorId: station.connectorId,
      idTag: station.idTag,
      iterations,
      password: station.password || password,
      baseWsUrl
    });

    return client;
  });

  clients.forEach((client, index) => {
    const delayMs = connectStaggerMs * index;
    setTimeout(() => client.connect(), delayMs);
  });

  process.on("SIGINT", () => {
    log("SYSTEM", "Stopping station simulations");
    clients.forEach((client) => client.close("Process interrupted"));
    setTimeout(() => process.exit(0), 500);
  });
}

start().catch((error) => {
  log("SYSTEM", `Fatal error: ${error.message}`);
  process.exit(1);
});
