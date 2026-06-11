const crypto = require("crypto");

const CALL = 2;

function createCall(action, payload) {
  return [CALL, crypto.randomUUID(), action, payload];
}

function createHeartbeat() {
  return createCall("Heartbeat", {});
}

function createBootNotification({ stationId }) {
  return createCall("BootNotification", {
    chargePointModel: "01",
    chargePointSerialNumber: stationId,
    chargePointVendor: "CN.TH",
    firmwareVersion: "THJK07003Q-3_OCPPJ16_1.11.25.07.31.Beta1"
  });
}

function createAuthorize({ idTag }) {
  return createCall("Authorize", {
    idTag
  });
}

function createStatusNotification({ connectorId, status, errorCode = "NoError" }) {
  return createCall("StatusNotification", {
    connectorId,
    errorCode,
    status,
    timestamp: new Date().toISOString()
  });
}

function createStartTransaction({ connectorId, idTag, meterStart }) {
  return createCall("StartTransaction", {
    connectorId,
    idTag,
    meterStart,
    timestamp: new Date().toISOString()
  });
}

function createMeterValues({ connectorId, transactionId, energyWh, powerKw, currentA, voltageV, soc }) {
  const timestamp = new Date().toISOString();

  return createCall("MeterValues", {
    connectorId,
    transactionId,
    meterValue: [
      {
        timestamp,
        sampledValue: [
          {
            value: String(energyWh),
            measurand: "Energy.Active.Import.Register",
            unit: "Wh"
          },
          {
            value: String(powerKw),
            measurand: "Power.Active.Import",
            unit: "kW"
          },
          {
            value: String(currentA),
            measurand: "Current.Import",
            unit: "A"
          },
          {
            value: String(voltageV),
            measurand: "Voltage",
            unit: "V"
          },
          {
            value: String(soc),
            measurand: "SoC",
            unit: "Percent"
          }
        ]
      }
    ]
  });
}

function createStopTransaction({ idTag, transactionId, meterStop }) {
  const timestamp = new Date().toISOString();

  return createCall("StopTransaction", {
    transactionId,
    meterStop,
    timestamp,
    idTag
  });
}

module.exports = {
  createHeartbeat,
  createBootNotification,
  createAuthorize,
  createStatusNotification,
  createStartTransaction,
  createMeterValues,
  createStopTransaction
};
