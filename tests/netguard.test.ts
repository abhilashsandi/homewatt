import net from "node:net";
import { describe, expect, it } from "vitest";
import guard from "../scripts/netguard.cjs";

describe("AC-42 network guard", () => {
  it("blocks and records fetch to another host", async () => {
    await expect(fetch("http://example.com/")).rejects.toThrow();
    expect(guard.takeViolations()).toContain("example.com");
  });

  it("blocks and records raw sockets to an address", () => {
    expect(() => net.connect(80, "192.0.2.1")).toThrow(/blocked/);
    expect(guard.takeViolations()).toEqual(["192.0.2.1"]);
  });

  it("allows localhost", async () => {
    const server = net.createServer((s) => s.end()).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const { port } = server.address() as net.AddressInfo;
    await new Promise<void>((resolve, reject) => {
      net.connect(port, "127.0.0.1").on("error", reject).on("connect", resolve);
    });
    server.close();
    expect(guard.takeViolations()).toEqual([]);
  });
});
