// The public-address rule, every range and both sides of each edge (5.4 rule 3; threat O1).
import { describe, expect, it } from 'vitest';
import { ipv4ToNumber, isPublicIpv4, NOT_PUBLIC } from './public-address.ts';

const text = (value: number): string =>
  [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');

describe('isPublicIpv4', () => {
  it('refuses the first and last address of every range, and accepts the ones just outside', () => {
    for (const [network, bits] of NOT_PUBLIC) {
      const start = ipv4ToNumber(network);
      expect(start, network).not.toBeNull();
      if (start === null) continue;
      const end = start + 2 ** (32 - bits) - 1;
      expect(isPublicIpv4(text(start)), `${network}/${bits} first`).toBe(false);
      expect(isPublicIpv4(text(end)), `${network}/${bits} last`).toBe(false);
      expect(isPublicIpv4(text(start + 2 ** (31 - bits))), `${network}/${bits} middle`).toBe(false);
    }
    // Just outside each range, where the neighbour is not another refused range.
    for (const outside of [
      '1.0.0.0',
      '9.255.255.255',
      '11.0.0.0',
      '100.63.255.255',
      '100.128.0.0',
      '126.255.255.255',
      '128.0.0.0',
      '169.253.255.255',
      '169.255.0.0',
      '172.15.255.255',
      '172.32.0.0',
      '191.255.255.255',
      '192.0.1.255',
      '192.0.3.0',
      '192.88.98.255',
      '192.88.100.0',
      '192.167.255.255',
      '192.169.0.0',
      '198.17.255.255',
      '198.20.0.0',
      '198.51.99.255',
      '198.51.101.0',
      '203.0.112.255',
      '203.0.114.0',
      '223.255.255.255',
    ]) {
      expect(isPublicIpv4(outside), outside).toBe(true);
    }
  });

  it('refuses the addresses the review names', () => {
    for (const inside of [
      '127.0.0.1',
      '10.0.0.5',
      '172.30.0.3', // the API on the edge network
      '172.17.0.1', // Docker's default bridge
      '192.168.1.1',
      '169.254.169.254', // the cloud's metadata service
      '169.254.169.253', // its resolver
      '100.100.100.200',
      '0.0.0.0',
      '255.255.255.255',
      '224.0.0.251',
    ]) {
      expect(isPublicIpv4(inside), inside).toBe(false);
    }
  });

  it('refuses everything that is not a plain dotted quad', () => {
    for (const odd of [
      '',
      '8.8.8',
      '8.8.8.8.8',
      '08.8.8.8',
      '0x8.8.8.8',
      '8.8.8.256',
      '134744072',
      '8.8.8.8 ',
      ' 8.8.8.8',
      '8.8.8.8\n',
      '::ffff:8.8.8.8',
      '::1',
      '2001:db8::1',
      'localhost',
      '8.8.8.-1',
      '８.8.8.8',
    ]) {
      expect(isPublicIpv4(odd), JSON.stringify(odd)).toBe(false);
    }
  });

  it('accepts ordinary public addresses', () => {
    for (const fine of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '13.54.0.1', '172.217.0.1']) {
      expect(isPublicIpv4(fine), fine).toBe(true);
    }
  });
});
