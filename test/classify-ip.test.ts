import { describe, expect, test } from "vitest";
import { parseCidr, parseIp, inCidr } from "../src/ip";

describe("parseIp", () => {
  test.each(["1.2.3.4", "255.255.255.255", "::1", "2001:db8::", "::", "2001:db8:0:0:0:0:0:1", "::ffff:1.2.3.4"])(
    "parses %s",
    (ip) => expect(parseIp(ip)).not.toBeNull(),
  );
  test.each(["", "1.2.3", "1.2.3.256", "01.2.3.4x", "abc", "1:2:3:4:5:6:7:8:9", "2001:db8:::1", "::1::", " 1.2.3.4", "1.2.3.4/32"])(
    "rejects %j",
    (ip) => expect(parseIp(ip)).toBeNull(),
  );
  test("an IPv4-mapped IPv6 address is treated as IPv4", () => {
    expect(parseIp("::ffff:66.249.66.1")).toEqual(parseIp("66.249.66.1"));
  });
});

describe("inCidr", () => {
  const c = (s: string) => parseCidr(s)!;
  const ip = (s: string) => parseIp(s)!;
  test("IPv4", () => {
    expect(inCidr(ip("66.249.66.1"), c("66.249.66.0/24"))).toBe(true);
    expect(inCidr(ip("66.249.67.1"), c("66.249.66.0/24"))).toBe(false);
    expect(inCidr(ip("10.0.0.1"), c("0.0.0.0/0"))).toBe(true);
    expect(inCidr(ip("1.2.3.4"), c("1.2.3.4/32"))).toBe(true);
    expect(inCidr(ip("1.2.3.5"), c("1.2.3.4/32"))).toBe(false);
    expect(inCidr(ip("192.178.5.31"), c("192.178.5.0/27"))).toBe(true);
    expect(inCidr(ip("192.178.5.32"), c("192.178.5.0/27"))).toBe(false);
  });
  test("IPv6", () => {
    expect(inCidr(ip("2001:4860:4801:10::1"), c("2001:4860:4801:10::/60"))).toBe(true);
    expect(inCidr(ip("2001:4860:4801:1f:ffff::1"), c("2001:4860:4801:10::/60"))).toBe(true);
    expect(inCidr(ip("2001:4860:4801:20::1"), c("2001:4860:4801:10::/60"))).toBe(false);
    expect(inCidr(ip("2600::1"), c("2600::/16"))).toBe(true);
    expect(inCidr(ip("2601::1"), c("2600::/16"))).toBe(false);
    expect(inCidr(ip("::1"), c("::1/128"))).toBe(true);
  });
  test("families never match each other", () => {
    expect(inCidr(ip("0.0.0.1"), c("::/0"))).toBe(false);
    expect(inCidr(ip("::1"), c("0.0.0.0/0"))).toBe(false);
  });
  test("rejects bad CIDRs", () => {
    expect(parseCidr("1.2.3.0/33")).toBeNull();
    expect(parseCidr("::/129")).toBeNull();
    expect(parseCidr("1.2.3.0")).toBeNull();
  });
});
