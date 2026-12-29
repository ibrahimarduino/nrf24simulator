# Virtual API

English | [العربية](ar/VIRTUAL_API.md)

```javascript
function setup(radio) {
  radio.begin();
  radio.setChannel(76);
  radio.setDataRate("1Mbps");
  radio.openWritingPipe("NODE2");   // a node name or a hexadecimal address
}

function loop(radio) {
  radio.write({ temperature: 25, humidity: 60 });
  delay(1000);
}
```

## radio

| Function | Description |
|---|---|
| `begin()` `isChipConnected()` | Return `true` |
| `setChannel(0-125)` `getChannel()` | Channel |
| `setDataRate("250kbps"\|"1Mbps"\|"2Mbps")` | Data rate |
| `setPALevel("MIN"\|"LOW"\|"HIGH"\|"MAX")` | -18, -12, -6 or 0 dBm |
| `setAutoAck(bool)` `setRetries(delay, count)` | ARD = (delay+1)×250 µs |
| `setPayloadSize(1-32)` `setCRCLength(0\|8\|16)` `setAddressWidth(3-5)` | Static payload size, CRC bits, address bytes |
| `enableDynamicPayloads()` `disableDynamicPayloads()` `enableAckPayload()` | Payload modes |
| `openWritingPipe(address)` | Transmit address |
| `openReadingPipe(pipe, address)` `closeReadingPipe(pipe)` | Receive pipes |
| `startListening()` `stopListening()` | Switch receive mode on or off |
| `write(data, noAck?)` | Text, an object (JSON) or a byte array, 1 to 32 bytes |
| `lastWriteOk()` | Result of the last write: `true`, `false` or `null` |
| `available()` `availablePipe()` `read()` `readBytes()` | Read from the FIFO |
| `writeAckPayload(pipe, data)` | Up to 3 payloads per pipe |
| `powerDown()` `powerUp()` | Power mode |

Global: `delay(ms)`, `millis()`, `Serial.println()`, `console.log()`, `sensors.read(key?)` for wired sensors, `actuator.write(value)`, `node.id`, `node.name`.

## Differences from the RF24 library

1. **`write()` does not return the transmission result.** It returns `true` when the command is accepted. Later commands wait for the transmission to finish, but its result is read with `lastWriteOk()` in the next call.
2. **Commands run after the function returns.** Each call to `loop()` collects commands, which then run in order in simulated time. So `millis()` does not change within one call, and messages that arrive during `delay()` appear only in the next call.
3. **`read()` returns the value directly** (an object, text or bytes) instead of filling a buffer.
4. **A payload longer than 32 bytes is an error**, whereas RF24 silently truncates it.
5. **Invalid values stop the script** with a clear message instead of being adjusted.
6. **`write()` while listening is an error.** Call `stopListening()` first.
7. If `loop()` does not call `delay()`, there is a pause between calls (100 ms by default, adjustable).
8. `writeFast`, `startWrite`, `txStandBy`, `testCarrier` and IRQ interrupts are not available.
9. The initial address and channel come from the node's settings in the interface.

## Limits

Each node has its own interpreter with 8 MB of memory, a 256 KB stack, 500 commands per call and an instruction limit (about two million simple loop iterations). If a limit is exceeded, the node's script stops and a message appears in the serial monitor. `Math.random()` and `Date.now()` follow the simulation's seed and clock.
