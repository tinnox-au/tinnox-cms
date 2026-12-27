/**
 * The public-address rule (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 3): the
 * data fetcher connects only to an IPv4 address that is on the public internet. Everything else
 * is refused: this host, private and shared networks, link-local (the cloud's metadata service
 * is there), the documentation and benchmark ranges, multicast and the reserved top.
 *
 * Arithmetic only, so it needs no network module and the table test can walk every edge. The
 * same ranges are in the server's firewall (infra/deploy/data-fetcher/firewall.nft), which is the
 * rule a taken-over process cannot ignore; data-fetcher-firewall.test.ts holds the two lists equal.
 */
export const NOT_PUBLIC: readonly (readonly [network: string, bits: number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/**
 * A dotted quad as a number, or null for anything else. Four decimal parts of 0 to 255 with no
 * leading zero: "010.0.0.1" and "0x7f.1" are other machines' spellings of other addresses, and
 * an address spelt so is not one this process connects to.
 */
export function ipv4ToNumber(text: string): number | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (parts === null) return null;
  let value = 0;
  for (const part of parts.slice(1)) {
    if (part.length > 1 && part.startsWith('0')) return null;
    const byte = Number(part);
    if (byte > 255) return null;
    value = value * 256 + byte;
  }
  return value;
}

export function isPublicIpv4(text: string): boolean {
  const address = ipv4ToNumber(text);
  if (address === null) return false;
  return !NOT_PUBLIC.some(([network, bits]) => {
    const size = 2 ** (32 - bits);
    const start = ipv4ToNumber(network) ?? Number.NaN;
    return address >= start && address < start + size;
  });
}
