# OCPP WebSocket Automation

Node.js automation for simulating multiple OCPP 1.6 charging stations over WebSocket.

The script connects all configured stations in parallel, authenticates each connection with Basic Authorization, uses the `ocpp1.6` WebSocket subprotocol, sends Heartbeat, sends Boot Notification, starts a transaction, sends multiple `MeterValues` with changing SoC, and stops the transaction with the `transactionId` returned by the CSMS.

## Requirements

- Node.js 18 or newer
- Access to the target OCPP WebSocket server

## Setup

```bash
npm install
copy .env.example .env
npm start
```

When you run `npm start`, the script asks for the number of transaction iterations per station:

```text
Number of iterations per station [5]:
```

Press Enter to use the `.env` default, or type a number such as `10`.

Station connections can be staggered with:

```env
STATION_CONNECT_STAGGER_MS=1000
```

This waits 1 second between starting each station connection.

On macOS/Linux, use:

```bash
cp .env.example .env
```

Edit `.env` if you need to change the server URL, password, id tag, connector id, or timing.

## Configuration

Station IDs, connector IDs, and ID tokens are configured in `src/config/stations.js`.

Default stations:

```text
YatriTest: connector 2, idTag 533aa67c
YatriTest2: connector 1, idTag 533aa67c
YatriTest3: connector 1, idTag 533aa67c
YatriTest4: connector 2, idTag 0cfde583
YatriTest5: connector 2, idTag 0cfde583
YatriTest6: connector 1, idTag 0cfde583
```

The password and accepted ID tokens are read from:

```env
PASSWORD=Yatri@1234567890
ID_TAGS=533aa67c,7f708d35,6b1a1a5b,d52eb020,0cfde583,0cfde580,0cfde581
```

Each station randomly chooses one token from `ID_TAGS` when it starts.

Each station connects to:

```text
BASE_WS_URL/STATION_ID
```

For example:

```text
wss://citrineos-local.yatrimotorcycle.com:4005/ocpp/1.6/tenant1/YatriTest
```

## OCPP Flow

For each station, the script:

1. Opens a WebSocket connection with `ocpp1.6`
2. Sends `Heartbeat`
3. Sends `BootNotification`
4. Sends `StartTransaction` after the Boot Notification response
5. Waits for the `StartTransaction` `CALLRESULT`
6. Extracts `transactionId`
7. Sends multiple `MeterValues` using that `transactionId`, changing SoC each time
8. Sends `StopTransaction` after the final meter response
9. Repeats the transaction cycle until `ITERATIONS` is complete
10. Logs sent messages, received messages, errors, and disconnects

Messages sent to the WebSocket are raw OCPP arrays, for example:

```json
[2, "message-id", "MeterValues", { "connectorId": 1 }]
```

The script does not send backend log wrappers.

## Logs

Console logs are grouped by station name.

The file `src/logs/ocpp-automation.log` is also written when the script runs.

## Useful Environment Variables

```env
BASE_WS_URL=wss://citrineos-local.yatrimotorcycle.com:4005/ocpp/1.6/tenant1
PASSWORD=Yatri@1234567890
ID_TAGS=533aa67c,7f708d35,6b1a1a5b,d52eb020,0cfde583,0cfde580,0cfde581
RUN_ONCE=true
ITERATIONS=1
STATION_CONNECT_STAGGER_MS=1000
HEARTBEAT_INTERVAL_MS=30000
CALL_TIMEOUT_MS=20000
METER_VALUES_INTERVAL_MS=30000
METER_VALUES_COUNT=3
STOP_TRANSACTION_AFTER_MS=5000
```
