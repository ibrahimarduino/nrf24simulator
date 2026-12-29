/**
 * Runs inside the QuickJS sandbox before the user's code. The sandbox has no host functions:
 * scripts receive JSON and return a JSON list of commands, which the engine validates.
 */
export const PRELUDE = String.raw`
(function (g) {
  "use strict";
  var MAX_COMMANDS = 500, cmds = [], ctx = null, consumed = 0, seed = g.__seed >>> 0;
  var stringify = JSON.stringify, parse = JSON.parse, isArray = Array.isArray;
  delete g.__seed;
  function push(c) { if (cmds.length >= MAX_COMMANDS) throw new Error("Too many operations in one call (max " + MAX_COMMANDS + ")"); cmds[cmds.length] = c; }
  function utf8(s) {
    var e = encodeURIComponent(s), out = [];
    for (var i = 0; i < e.length; i++) { if (e[i] === "%") { out.push(parseInt(e.substr(i + 1, 2), 16)); i += 2; } else out.push(e.charCodeAt(i)); }
    return out;
  }
  function decode(b) {
    var n = b.length; while (n > 0 && b[n - 1] === 0) n--;
    var s = ""; for (var i = 0; i < n; i++) s += "%" + (b[i] < 16 ? "0" : "") + b[i].toString(16);
    try { return decodeURIComponent(s); } catch (e) { return null; }
  }
  function toBytes(v) {
    var b;
    if (v instanceof Uint8Array || isArray(v)) { b = []; for (var i = 0; i < v.length; i++) b.push(v[i] & 255); }
    else b = utf8(typeof v === "string" ? v : stringify(v));
    if (b.length < 1 || b.length > 32) throw new RangeError("Payload is " + b.length + " bytes; nRF24L01 allows 1 to 32");
    return b;
  }
  function addr(a) { return typeof a === "number" ? a.toString(16).toUpperCase() : String(a); }
  function config(key) { return function (value, extra) { push({ op: "config", key: key, value: value, extra: extra }); }; }
  var radio = {
    begin: function () { return true; },
    isChipConnected: function () { return true; },
    setChannel: function (c) { if (!(c >= 0 && c <= 125) || c % 1) throw new RangeError("Channel must be an integer 0-125"); ctx.channel = c; push({ op: "config", key: "channel", value: c }); },
    getChannel: function () { return ctx.channel; },
    setDataRate: config("dataRate"),
    setPALevel: config("paLevel"),
    setAutoAck: config("autoAck"),
    setRetries: config("retries"),
    setPayloadSize: config("payloadSize"),
    setCRCLength: config("crc"),
    setAddressWidth: config("addressWidth"),
    enableDynamicPayloads: function () { push({ op: "config", key: "dynamicPayload", value: true }); },
    disableDynamicPayloads: function () { push({ op: "config", key: "dynamicPayload", value: false }); },
    enableAckPayload: function () { push({ op: "config", key: "ackPayload", value: true }); },
    openWritingPipe: function (a) { push({ op: "openWritingPipe", address: addr(a) }); },
    openReadingPipe: function (p, a) { push({ op: "openReadingPipe", pipe: p, address: addr(a) }); },
    closeReadingPipe: function (p) { push({ op: "closeReadingPipe", pipe: p }); },
    startListening: function () { ctx.listening = true; push({ op: "listen", on: true }); },
    stopListening: function () { ctx.listening = false; push({ op: "listen", on: false }); },
    write: function (v, noAck) {
      if (ctx.listening) throw new Error("write() while listening: call radio.stopListening() first");
      push({ op: "write", bytes: toBytes(v), noAck: noAck === true }); return true;
    },
    lastWriteOk: function () { return ctx.lastWrite; },
    writeAckPayload: function (p, v) { push({ op: "ackPayload", pipe: p, bytes: toBytes(v) }); },
    available: function () { return consumed < ctx.rx.length; },
    availablePipe: function () { return consumed < ctx.rx.length ? ctx.rx[consumed].pipe : null; },
    readBytes: function () { return consumed < ctx.rx.length ? ctx.rx[consumed++].bytes : null; },
    read: function () {
      var b = radio.readBytes(); if (b === null) return null;
      var s = decode(b); if (s === null) return b;
      try { return parse(s); } catch (e) { return s; }
    },
    powerDown: function () { push({ op: "power", on: false }); },
    powerUp: function () { push({ op: "power", on: true }); }
  };
  function text(args) { var o = []; for (var i = 0; i < args.length; i++) o.push(typeof args[i] === "string" ? args[i] : stringify(args[i])); return o.join(" ").slice(0, 500); }
  function log() { push({ op: "log", text: text(arguments) }); }
  g.Serial = { begin: function () {}, print: log, println: log };
  g.console = { log: log };
  g.delay = function (ms) { ms = Number(ms); if (!(ms >= 0)) throw new RangeError("delay() needs a non-negative number"); push({ op: "delay", ms: ms }); };
  g.millis = function () { return Math.floor(ctx.timeMs); };
  g.sensors = { read: function (k) { return k === undefined ? ctx.sensors : ctx.sensors[k]; } };
  g.actuator = { write: function (v) { push({ op: "actuator", value: text([v]) }); } };
  g.node = { get id() { return ctx.nodeId; }, get name() { return ctx.name; } };
  // Seeded, so that runs can be repeated.
  Math.random = function () { seed = (seed + 0x6d2b79f5) >>> 0; var t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  Date.now = function () { return Math.floor(ctx.timeMs); };
  Object.defineProperty(g, "__run", { writable: false, configurable: false, value: function (fn, json) {
    ctx = parse(json); cmds = []; consumed = 0; var error = null;
    try {
      if (typeof g[fn] === "function") g[fn](radio);
      else if (fn === "loop") throw new Error("The script does not define loop(radio)");
    } catch (e) { error = e && e.message ? (e.name || "Error") + ": " + e.message : String(e); }
    return stringify({ commands: cmds, consumed: consumed, error: error });
  } });
})(globalThis);
`;
