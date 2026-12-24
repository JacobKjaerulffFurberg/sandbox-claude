// The person's own computer and network, as addresses. Every sandbox is closed for all of them. The person can open one server
// in there, such as an API that needs their VPN. Then its address is cut out of the closed ranges, and nothing else is.
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';

export const OWN_NETWORK = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '::/127', 'fc00::/7', 'fe80::/10'];
// This computer itself, and addresses that only mean something on one cable, such as the one cloud machines give keys on.
const NEVER = ['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '::/127', 'fe80::/10'];

const bitsOf = (address) => (net.isIPv6(address) ? 128 : 32);
function toNumber(address) {
  if (net.isIPv4(address)) return address.split('.').reduce((n, part) => n * 256n + BigInt(part), 0n);
  const [head, tail] = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`).split('::');
  const parts = (text) => (text ? text.split(':') : []);
  const all = tail === undefined ? parts(head) : [...parts(head), ...Array(8 - parts(head).length - parts(tail).length).fill('0'), ...parts(tail)];
  return all.reduce((n, part) => n * 65536n + BigInt(`0x${part}`), 0n);
}
function toText(n, bits) {
  if (bits === 32) return [24n, 16n, 8n, 0n].map((by) => (n >> by) & 255n).join('.');
  return Array.from({ length: 8 }, (_, i) => ((n >> BigInt(112 - 16 * i)) & 65535n).toString(16)).join(':');
}
const holds = (range, address) => {
  const [start, size] = range.split('/');
  if (bitsOf(start) !== bitsOf(address)) return false;
  const rest = BigInt(bitsOf(start) - Number(size));
  return toNumber(start) >> rest === toNumber(address) >> rest;
};

// The ranges, as smaller ranges that together hold everything but these addresses.
export function closedWithout(addresses, ranges = OWN_NETWORK) {
  return addresses.reduce(
    (list, address) =>
      list.flatMap((range) => {
        if (!holds(range, address)) return [range];
        const bits = bitsOf(address);
        const out = [];
        for (let size = Number(range.split('/')[1]) + 1; size <= bits; size++) {
          const rest = BigInt(bits - size);
          out.push(`${toText(((toNumber(address) >> rest) ^ 1n) << rest, bits)}/${size}`);
        }
        return out;
      }),
    ranges,
  );
}

// "::ffff:10.1.2.3" is an IPv4 address in other clothes.
const plain = (address) => address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase();
export const isInside = (address) => OWN_NETWORK.some((range) => holds(range, address));
export const isNever = (address) => NEVER.some((range) => holds(range, address)) || Object.values(os.networkInterfaces()).flat().some((one) => plain(one.address) === address);

// Names that only a private network has. Other names can be in there too: that shows when they are looked up.
export const hasInsideName = (host) => /\.(?:local|internal|lan|home|intranet|corp|private)$/.test(host);

// Asks this computer, so a name that only exists on the VPN is found too. Many devices also have an address (fe80) that works
// on one cable only. That one stays closed, and the others do the work.
export async function addressesOf(host) {
  try {
    return [...new Set((await dns.lookup(host, { all: true })).map((one) => plain(one.address)).filter((one) => !holds('fe80::/10', one)))];
  } catch {
    return [];
  }
}
