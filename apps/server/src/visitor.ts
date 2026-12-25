/**
 * Who a rate limit counts. An IPv6 connection is handed at least a /64, so its
 * addresses count as one visitor; an IPv4 address counts by itself.
 */
export function visitorKey(address: string): string {
  const mapped = /^::ffff:(\d+(?:\.\d+){3})$/i.exec(address)?.[1];
  if (mapped) return mapped;
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - start.length - end.length);
  const groups = [...start, ...Array<string>(gap).fill('0'), ...end];
  const network = groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16));
  return network.join(':') + '::/64';
}
