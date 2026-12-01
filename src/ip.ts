// A small IPv4/IPv6 CIDR matcher for classify's range check, so the script needs no package.
// Addresses are held as 32-bit words: one word for IPv4, four for IPv6.

export interface Ip {
  v: 4 | 6;
  words: number[];
}

export interface Cidr extends Ip {
  prefix: number;
}

function parseV4(s: string): number[] | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const b = Number(p);
    if (b > 255) return null;
    n = n * 256 + b;
  }
  return [n >>> 0];
}

function parseV6(s: string): number[] | null {
  // An embedded IPv4 tail ("::ffff:1.2.3.4") is rewritten as its two hextets.
  const lastColon = s.lastIndexOf(":");
  if (s.includes(".", lastColon)) {
    const v4 = parseV4(s.slice(lastColon + 1));
    if (!v4) return null;
    s = s.slice(0, lastColon + 1) + (v4[0] >>> 16).toString(16) + ":" + (v4[0] & 0xffff).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const toHextets = (h: string) => (h === "" ? [] : h.split(":"));
  const head = toHextets(halves[0]);
  const tail = halves.length === 2 ? toHextets(halves[1]) : [];
  for (const h of [...head, ...tail]) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(h)) return null;
  }
  const given = head.length + tail.length;
  if (halves.length === 2 ? given > 7 : given !== 8) return null;
  const hextets = [
    ...head.map((h) => parseInt(h, 16)),
    ...new Array<number>(8 - given).fill(0),
    ...tail.map((h) => parseInt(h, 16)),
  ];
  const words: number[] = [];
  for (let i = 0; i < 8; i += 2) words.push(((hextets[i] << 16) | hextets[i + 1]) >>> 0);
  return words;
}

/** Parses an IPv4 or IPv6 address. An IPv4-mapped IPv6 address (::ffff:a.b.c.d) becomes IPv4. */
export function parseIp(s: string): Ip | null {
  if (s.includes(":")) {
    const words = parseV6(s);
    if (!words) return null;
    if (words[0] === 0 && words[1] === 0 && words[2] === 0xffff) return { v: 4, words: [words[3]] };
    return { v: 6, words };
  }
  const words = parseV4(s);
  return words ? { v: 4, words } : null;
}

/** Parses "address/prefix". */
export function parseCidr(s: string): Cidr | null {
  const slash = s.indexOf("/");
  if (slash < 0) return null;
  const prefixText = s.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixText)) return null;
  const prefix = Number(prefixText);
  const addr = s.slice(0, slash);
  // Parse the network without IPv4-mapped folding, so a v6 CIDR stays v6.
  const words = addr.includes(":") ? parseV6(addr) : parseV4(addr);
  if (!words) return null;
  const v = addr.includes(":") ? 6 : 4;
  if (prefix > (v === 4 ? 32 : 128)) return null;
  return { v, words, prefix };
}

/** Whether the address is inside the network. Different families never match. */
export function inCidr(ip: Ip, cidr: Cidr): boolean {
  if (ip.v !== cidr.v) return false;
  let bits = cidr.prefix;
  for (let i = 0; i < cidr.words.length && bits > 0; i++) {
    const take = Math.min(bits, 32);
    const mask = take === 32 ? 0xffffffff : (0xffffffff << (32 - take)) >>> 0;
    if (((ip.words[i] & mask) >>> 0) !== ((cidr.words[i] & mask) >>> 0)) return false;
    bits -= take;
  }
  return true;
}
