type RequestIpSource =
  | {
      ip?: string | null;
      socket?: {
        remoteAddress?: string | null;
      } | null;
    }
  | null
  | undefined;

export const getRequestIpAddress = (request: RequestIpSource): string | undefined => {
  const rawValue = request?.ip || request?.socket?.remoteAddress;
  if (typeof rawValue !== 'string') {
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice('::ffff:'.length);
  }

  return trimmed;
};
