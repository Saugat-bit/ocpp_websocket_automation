const WebSocket = require("ws");
const { basicAuth } = require("../utils/auth");
const { log } = require("../utils/logger");
const { randomFloat, randomInt } = require("../utils/random");
const {
  createHeartbeat,
  createBootNotification,
  createStartTransaction,
  createMeterValues,
  createStopTransaction
} = require("./messages");

const CALLRESULT = 3;
const CALLERROR = 4;

class StationClient {
  constructor({ stationId, connectorId, idTag, iterations, password, baseWsUrl }) {
    this.stationId = stationId;
    this.connectorId = connectorId;
    this.idTagValue = idTag || chooseIdTag();
    this.password = password;
    this.baseWsUrl = baseWsUrl.replace(/\/$/, "");
    this.ws = null;
    this.pendingCalls = new Map();
    this.transactionId = null;
    this.meterStart = 25936050 + Math.floor(Math.random() * 1000);
    this.currentMeter = this.meterStart;
    this.timers = new Set();
    this.closedByClient = false;
    this.bootNotificationSent = false;
    this.heartbeatStarted = false;
    this.currentIteration = 1;
    this.iterationsCount = Math.max(1, Number(iterations || process.env.ITERATIONS || 1));
    this.currentSoc = randomInt(45, 65);
    this.meterValuesSent = 0;
  }

  connect() {
    const url = `${this.baseWsUrl}/${encodeURIComponent(this.stationId)}`;

    log(this.stationId, "Connecting...");

    // WebSocket headers are added here. The ws package adds Sec-WebSocket-Protocol from the second argument.
    this.ws = new WebSocket(url, "ocpp1.6", {
      headers: {
        authorization: basicAuth(this.stationId, this.password)
      }
    });

    this.ws.on("open", () => {
      log(this.stationId, "Connected");
      this.sendInitialHeartbeat();
    });

    this.ws.on("message", (data) => this.handleMessage(data));

    this.ws.on("error", (error) => {
      log(this.stationId, `WebSocket error: ${error.message}`);
    });

    this.ws.on("close", (code, reasonBuffer) => {
      const reason = reasonBuffer.toString() || "No reason";
      this.clearTimers();

      if (this.closedByClient) {
        log(this.stationId, "Disconnected");
        return;
      }

      if (code === 1008 || code === 4401 || code === 4403) {
        log(this.stationId, `Authentication or policy failure. code=${code}, reason=${reason}`);
        return;
      }

      log(this.stationId, `Connection closed unexpectedly. code=${code}, reason=${reason}`);
    });
  }

  startHeartbeat() {
    if (this.runOnce || this.heartbeatStarted) {
      return;
    }

    this.heartbeatStarted = true;
    const heartbeatIntervalMs = Number(process.env.HEARTBEAT_INTERVAL_MS || 30000);
    const timer = setInterval(() => this.sendHeartbeat(), heartbeatIntervalMs);
    this.timers.add(timer);
  }

  sendInitialHeartbeat() {
    this.sendHeartbeat();
  }

  sendHeartbeat() {
    if (this.pendingCalls.size > 0) {
      log(this.stationId, "Skipped Heartbeat because another OCPP call is pending");
      return;
    }

    const message = createHeartbeat();
    this.sendCall(message, "Heartbeat");
  }

  sendBootNotification() {
    const message = createBootNotification({
      stationId: this.stationId
    });

    this.sendCall(message, "BootNotification");
  }

  sendStartTransaction() {
    // StartTransaction is sent here after BootNotification gets a CSMS response.
    const message = createStartTransaction({
      connectorId: this.connectorId,
      idTag: this.idTag,
      meterStart: this.meterStart
    });

    this.sendCall(message, "StartTransaction");
  }

  handleMessage(data) {
    const raw = data.toString();
    let message;

    try {
      message = JSON.parse(raw);
    } catch (error) {
      log(this.stationId, "Invalid JSON received", raw);
      return;
    }

    log(this.stationId, "Received", message);

    if (!Array.isArray(message)) {
      log(this.stationId, "Ignored non-OCPP-array message", message);
      return;
    }

    const [messageTypeId, uniqueId, payloadOrErrorCode, errorDescription] = message;
    const pending = this.pendingCalls.get(uniqueId);

    if (messageTypeId === CALLERROR) {
      this.pendingCalls.delete(uniqueId);
      log(this.stationId, `CALLERROR for ${pending?.action || "unknown call"}: ${payloadOrErrorCode}`, errorDescription);
      return;
    }

    if (messageTypeId !== CALLRESULT) {
      log(this.stationId, `Received unsupported message type ${messageTypeId}`);
      return;
    }

    if (!pending) {
      log(this.stationId, `Received CALLRESULT for unknown message id ${uniqueId}`);
      return;
    }

    this.pendingCalls.delete(uniqueId);
    clearTimeout(pending.timeout);

    if (pending.action === "BootNotification") {
      this.handleBootNotificationResponse(payloadOrErrorCode);
      return;
    }

    if (pending.action === "Heartbeat") {
      this.handleHeartbeatResponse(payloadOrErrorCode);
      return;
    }

    if (pending.action === "StartTransaction") {
      this.handleStartTransactionResponse(payloadOrErrorCode);
      return;
    }

    if (pending.action === "MeterValues") {
      this.handleMeterValuesResponse(payloadOrErrorCode);
      return;
    }

    if (pending.action === "StopTransaction") {
      log(this.stationId, "Received StopTransaction response", payloadOrErrorCode);
      this.handleStopTransactionComplete();
      return;
    }

    log(this.stationId, `Received ${pending.action} response`);
  }

  handleBootNotificationResponse(payload) {
    log(this.stationId, "Received BootNotification response", payload);

    if (payload?.status && payload.status !== "Accepted") {
      log(this.stationId, `BootNotification not accepted. status=${payload.status}`);
      this.close("BootNotification not accepted");
      return;
    }

    this.sendStartTransaction();
  }

  handleHeartbeatResponse(payload) {
    log(this.stationId, "Received Heartbeat response", payload);

    if (!this.bootNotificationSent) {
      this.bootNotificationSent = true;
      this.startHeartbeat();
      this.sendBootNotification();
    }
  }

  handleStartTransactionResponse(payload) {
    log(this.stationId, "Received StartTransaction response", payload);

    const status = payload?.idTagInfo?.status;

    if (status && status !== "Accepted") {
      log(this.stationId, `StartTransaction rejected. status=${status}`);
      this.close("StartTransaction rejected");
      return;
    }

    // transactionId is extracted here and reused for MeterValues and StopTransaction.
    this.transactionId = payload?.transactionId;

    if (this.transactionId === undefined || this.transactionId === null) {
      log(this.stationId, "Missing transactionId in StartTransaction response", payload);
      this.close("Missing transactionId");
      return;
    }

    log(this.stationId, `Transaction accepted. iteration ${this.currentIteration}/${this.iterations}, transactionId: ${this.transactionId}`);
    this.scheduleMeterValuesAndStop();
  }

  handleMeterValuesResponse(payload) {
    log(this.stationId, "Received MeterValues response", payload);

    if (this.meterValuesSent >= this.meterValuesCount) {
      this.scheduleStopTransaction();
      return;
    }

    const meterValuesIntervalMs = Number(process.env.METER_VALUES_INTERVAL_MS || 20000);
    const timer = setTimeout(() => this.sendNextMeterValues(), meterValuesIntervalMs);
    this.timers.add(timer);
  }

  handleStopTransactionComplete() {
    if (this.currentIteration >= this.iterations) {
      this.close("All iterations complete");
      return;
    }

    this.currentIteration += 1;
    this.transactionId = null;
    this.meterStart = this.currentMeter + Math.floor(Math.random() * 100) + 1;
    this.currentMeter = this.meterStart;
    this.currentSoc = randomInt(45, 65);
    this.meterValuesSent = 0;

    log(this.stationId, `Starting iteration ${this.currentIteration}/${this.iterations}`);
    this.sendStartTransaction();
  }

  scheduleMeterValuesAndStop() {
    this.meterValuesSent = 0;
    this.sendNextMeterValues();
  }

  scheduleStopTransaction() {
    const stopTransactionAfterMs = Number(process.env.STOP_TRANSACTION_AFTER_MS || 5000);
    const timer = setTimeout(() => this.sendStopTransaction(), stopTransactionAfterMs);
    this.timers.add(timer);
  }

  sendNextMeterValues() {
    this.sendMeterValues(this.meterValuesSent + 1);
  }

  get meterValuesCount() {
    return Math.max(1, Number(process.env.METER_VALUES_COUNT || 6));
  }

  sendMeterValues(sequenceNumber) {
    if (this.transactionId === null || this.transactionId === undefined) {
      log(this.stationId, "Skipped MeterValues because transactionId is missing");
      return;
    }

    this.currentMeter += Math.floor(Math.random() * 250) + 100;
    this.currentSoc = Math.min(100, this.currentSoc + randomInt(1, 4));
    this.meterValuesSent = sequenceNumber;

    // MeterValues are sent here after the transaction has been accepted.
    const message = createMeterValues({
      connectorId: this.connectorId,
      transactionId: this.transactionId,
      energyWh: this.currentMeter,
      powerKw: randomFloat(3.0, 7.2, 1),
      currentA: randomFloat(10.0, 32.0, 1),
      voltageV: randomInt(220, 240),
      soc: this.currentSoc
    });

    this.sendCall(message, "MeterValues", `Sent MeterValues #${sequenceNumber}`);
  }

  sendStopTransaction() {
    if (this.transactionId === null || this.transactionId === undefined) {
      log(this.stationId, "Skipped StopTransaction because transactionId is missing");
      return;
    }

    this.currentMeter += Math.floor(Math.random() * 250) + 100;

    // StopTransaction is sent here after the configured delay.
    const message = createStopTransaction({
      idTag: this.idTag,
      transactionId: this.transactionId,
      meterStop: this.currentMeter
    });

    this.sendCall(message, "StopTransaction");
  }

  sendCall(message, action, successLogMessage, metadata = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      log(this.stationId, `Message send failure: WebSocket is not open for ${action}`);
      return false;
    }

    const uniqueId = message[1];
    const timeout = this.createCallTimeout(uniqueId, action);
    this.pendingCalls.set(uniqueId, { action, createdAt: Date.now(), timeout, ...metadata });

    try {
      this.ws.send(JSON.stringify(message));
      log(this.stationId, successLogMessage || `Sent ${action}`, message);
      return true;
    } catch (error) {
      clearTimeout(timeout);
      this.pendingCalls.delete(uniqueId);
      log(this.stationId, `Message send failure for ${action}: ${error.message}`);
      return false;
    }
  }

  createCallTimeout(uniqueId, action) {
    const callTimeoutMs = Number(process.env.CALL_TIMEOUT_MS || 20000);

    return setTimeout(() => {
      if (!this.pendingCalls.has(uniqueId)) {
        return;
      }

      this.pendingCalls.delete(uniqueId);
      log(this.stationId, `${action} response timed out after ${callTimeoutMs}ms`);

      if (this.runOnce) {
        this.close(`${action} timeout`);
      }
    }, callTimeoutMs);
  }

  get idTag() {
    return this.idTagValue;
  }

  get runOnce() {
    return String(process.env.RUN_ONCE || "false").toLowerCase() === "true";
  }

  get iterations() {
    return this.iterationsCount;
  }

  close(reason) {
    this.closedByClient = true;
    this.clearTimers();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close(1000, reason);
      return;
    }

    log(this.stationId, "Disconnected");
  }

  clearTimers() {
    this.timers.forEach((timer) => {
      clearTimeout(timer);
      clearInterval(timer);
    });
    this.timers.clear();
  }
}

function chooseIdTag() {
  const idTags = (process.env.ID_TAGS || process.env.ID_TAG || "0cfde583")
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);

  return idTags[Math.floor(Math.random() * idTags.length)];
}

module.exports = { StationClient };
