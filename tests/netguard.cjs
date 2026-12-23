// Blocks every connection outside localhost and records the attempt.
// Loaded by the Vitest setup, and preloaded into the server during the e2e.
const net = require("node:net");
const fs = require("node:fs");

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::", ""]);
let violations = [];
const originalConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function guardedConnect(...args) {
  // net.connect passes an already normalized [options, callback] array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = first !== null && typeof first === "object" ? first : { port: first, host: typeof args[1] === "string" ? args[1] : undefined };
  const host = String(options.host ?? "localhost").replace(/^\[|\]$/g, "");
  if (options.path || LOCAL.has(host)) return originalConnect.apply(this, args);
  violations.push(host);
  if (process.env.NETGUARD_LOG) fs.appendFileSync(process.env.NETGUARD_LOG, `${host}\n`);
  throw new Error(`Network access to ${host} is blocked in tests`);
};

module.exports = {
  takeViolations() {
    const taken = violations;
    violations = [];
    return taken;
  },
};
