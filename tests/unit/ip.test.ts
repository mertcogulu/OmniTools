import { describe, expect, it } from "vitest";
import {
  classify, expandIPv6, formatIPv4, formatIPv6, ipv4Class, maskToPrefix, parseAddress, parseCidr, parseIPv4, parseIPv6, rangeToCidrs, subnet, toBinary, validate,
} from "@/tools/net/ip";

const v4 = (s: string) => parseIPv4(s)!;
const v6 = (s: string) => parseIPv6(s)!.value;

describe("parsing and formatting", () => {
  it("parses IPv4 strictly", () => {
    expect(formatIPv4(v4("192.168.1.10"))).toBe("192.168.1.10");
    for (const bad of ["256.1.1.1", "1.2.3", "1.2.3.4.5", "01.2.3.4", "1.2.3.-4", "a.b.c.d", ""]) expect(parseIPv4(bad), bad).toBeNull();
  });

  it("parses IPv6 and formats it per RFC 5952", () => {
    // Expected forms checked with Python's ipaddress module.
    expect(formatIPv6(v6("2001:0DB8:0000:0000:0000:ff00:0042:8329"))).toBe("2001:db8::ff00:42:8329");
    expect(formatIPv6(v6("2001:db8:0:0:1:0:0:1"))).toBe("2001:db8::1:0:0:1");
    expect(formatIPv6(v6("2001:db8:0:1:1:1:1:1"))).toBe("2001:db8:0:1:1:1:1:1");
    expect(formatIPv6(v6("::"))).toBe("::");
    expect(formatIPv6(v6("::1"))).toBe("::1");
    expect(formatIPv6(v6("fe80::"))).toBe("fe80::");
    expect(formatIPv6(v6("::ffff:192.0.2.128"))).toBe("::ffff:192.0.2.128");
    expect(formatIPv6(v6("::ffff:c000:280"))).toBe("::ffff:192.0.2.128");
    expect(formatIPv6(v6("64:ff9b::1.2.3.4"))).toBe("64:ff9b::102:304");
    expect(expandIPv6(v6("2001:db8::1"))).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(parseIPv6("fe80::1%eth0")).toMatchObject({ zone: "eth0" });
    for (const bad of ["1::2::3", "12345::", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "::g", "1:2:3:4:5:6:7::8:9", ":::", "::1.2.3"]) expect(parseIPv6(bad), bad).toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:7::")).not.toBeNull();
    expect(parseIPv6("1:2:3:4:5:6:1.2.3.4")).not.toBeNull();
    expect(parseAddress("[2001:db8::1]")?.family).toBe(6);
  });

  it("parses CIDR in several notations", () => {
    expect(parseCidr("10.1.2.3/8")).toMatchObject({ prefix: 8 });
    expect(parseCidr("10.1.2.3 255.255.240.0")).toMatchObject({ prefix: 20 });
    expect(parseCidr("10.1.2.3/255.255.255.252")).toMatchObject({ prefix: 30 });
    expect(parseCidr("10.1.2.3")).toMatchObject({ prefix: 32 });
    expect(parseCidr("2001:db8::/48")).toMatchObject({ prefix: 48 });
    expect(parseCidr("10.0.0.0/33")).toBeNull();
    expect(parseCidr("10.0.0.0/255.0.255.0")).toBeNull();
    expect(maskToPrefix("255.255.255.128")).toBe(25);
  });
});

describe("subnets", () => {
  it("matches Python's ipaddress for IPv4", () => {
    const s = subnet(4, v4("192.168.10.77"), 26);
    expect([s.network, s.last, s.firstHost, s.lastHost].map(formatIPv4)).toEqual(["192.168.10.64", "192.168.10.127", "192.168.10.65", "192.168.10.126"]);
    expect([s.size, s.hosts]).toEqual([BigInt(64), BigInt(62)]);
    expect([formatIPv4(s.mask), formatIPv4(s.wildcard)]).toEqual(["255.255.255.192", "0.0.0.63"]);
    const p2p = subnet(4, v4("10.0.0.0"), 31);
    expect([p2p.hosts, formatIPv4(p2p.firstHost), formatIPv4(p2p.lastHost)]).toEqual([BigInt(2), "10.0.0.0", "10.0.0.1"]);
    expect(subnet(4, v4("10.0.0.5"), 32).hosts).toBe(BigInt(1));
    expect(subnet(4, v4("1.2.3.4"), 0).size).toBe(BigInt(2) ** BigInt(32));
  });

  it("handles IPv6 prefixes", () => {
    const s = subnet(6, v6("2001:db8:abcd:12::1"), 48);
    expect(formatIPv6(s.network)).toBe("2001:db8:abcd::");
    expect(formatIPv6(s.last)).toBe("2001:db8:abcd:ffff:ffff:ffff:ffff:ffff");
    expect(s.size).toBe(BigInt(2) ** BigInt(80));
    expect(s.hosts).toBe(s.size);
  });

  it("splits ranges into the fewest CIDR blocks", () => {
    // Python: list(ipaddress.summarize_address_range(...))
    const r = rangeToCidrs(4, v4("192.168.0.10"), v4("192.168.0.100"));
    expect(r.blocks.map((b) => `${formatIPv4(b.network)}/${b.prefix}`)).toEqual([
      "192.168.0.10/31", "192.168.0.12/30", "192.168.0.16/28", "192.168.0.32/27", "192.168.0.64/27", "192.168.0.96/30", "192.168.0.100/32",
    ]);
    expect(rangeToCidrs(4, v4("0.0.0.0"), v4("255.255.255.255")).blocks).toEqual([{ network: BigInt(0), prefix: 0 }]);
    const r6 = rangeToCidrs(6, v6("2001:db8::"), v6("2001:db8::ff"));
    expect(r6.blocks.map((b) => `${formatIPv6(b.network)}/${b.prefix}`)).toEqual(["2001:db8::/120"]);
    expect(rangeToCidrs(4, v4("0.0.0.1"), v4("255.255.255.254"), 10).truncated).toBe(true);
  });
});

describe("classification and validation", () => {
  it("classifies special-purpose addresses", () => {
    const k4 = (s: string) => classify(4, v4(s));
    expect([k4("10.2.3.4"), k4("172.31.255.255"), k4("172.32.0.1"), k4("100.100.1.1"), k4("127.0.0.1"), k4("169.254.1.1")]).toEqual(["private", "private", "global", "shared", "loopback", "link-local"]);
    expect([k4("192.0.2.1"), k4("8.8.8.8"), k4("224.0.0.251"), k4("255.255.255.255"), k4("0.0.0.0"), k4("198.19.0.1")]).toEqual(["documentation", "global", "multicast", "broadcast", "unspecified", "benchmarking"]);
    const k6 = (s: string) => classify(6, v6(s));
    expect([k6("::1"), k6("fe80::1"), k6("fd12::1"), k6("2001:db8::1"), k6("2606:4700::1111"), k6("ff02::1"), k6("::ffff:1.2.3.4")]).toEqual([
      "loopback", "link-local", "unique-local", "documentation", "global", "multicast", "ipv4-mapped",
    ]);
    expect(ipv4Class(v4("172.16.0.1"))).toBe("B");
    expect(toBinary(4, v4("192.168.1.1"))).toBe("11000000.10101000.00000001.00000001");
  });

  it("validates lines with reasons", () => {
    expect(validate("2001:DB8::0:1")).toMatchObject({ ok: true, family: 6, normalized: "2001:db8::1", kind: "documentation" });
    expect(validate(" 8.8.8.8 ")).toMatchObject({ ok: true, family: 4, kind: "global" });
    expect(validate("192.168.1.256")).toMatchObject({ ok: false, reason: "octet-range" });
    expect(validate("192.168.01.1")).toMatchObject({ ok: false, reason: "leading-zero" });
    expect(validate("example.com")).toMatchObject({ ok: false, reason: "format" });
  });
});
