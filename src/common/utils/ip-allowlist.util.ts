export function isIpAllowed(ipAddress: string | undefined, whitelist: string[]): boolean {
  if (!whitelist.length) {
    return true;
  }
  if (!ipAddress) {
    return false;
  }

  const normalizedIp = ipAddress.replace(/^::ffff:/, '').trim();
  return whitelist.some(entry => {
    const candidate = entry.trim();
    if (!candidate) {
      return false;
    }
    if (candidate.includes('/')) {
      return isIpv4InCidr(normalizedIp, candidate);
    }
    return candidate === normalizedIp;
  });
}

function isIpv4InCidr(ipAddress: string, cidr: string): boolean {
  const [network, maskRaw] = cidr.split('/');
  const mask = Number(maskRaw);
  if (!Number.isInteger(mask) || mask < 0 || mask > 32) {
    return false;
  }

  const ipInt = ipv4ToInt(ipAddress);
  const networkInt = ipv4ToInt(network);
  if (ipInt === null || networkInt === null) {
    return false;
  }

  const maskInt = mask === 0 ? 0 : (~0 << (32 - mask)) >>> 0;
  return (ipInt & maskInt) === (networkInt & maskInt);
}

function ipv4ToInt(ipAddress: string): number | null {
  const parts = ipAddress.split('.');
  if (parts.length !== 4) {
    return null;
  }

  const numbers = parts.map(part => Number(part));
  if (numbers.some(entry => !Number.isInteger(entry) || entry < 0 || entry > 255)) {
    return null;
  }

  return (
    (((numbers[0] << 24) >>> 0) +
      ((numbers[1] << 16) >>> 0) +
      ((numbers[2] << 8) >>> 0) +
      (numbers[3] >>> 0)) >>>
    0
  );
}
