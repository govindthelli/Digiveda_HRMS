const TRANSIENT_PRISMA_CODES = new Set([
  'P1001', // cannot reach database
  'P1002', // database timeout
  'P1008', // operations timed out
  'P1017', // server has closed the connection
]);

const TRANSIENT_POOL_CODES = new Set([
  'P2024', // connection pool timeout
  'P2028', // transaction start timeout
]);

const TRANSIENT_MESSAGE_FRAGMENTS = [
  'server has closed the connection',
  'the database system is starting up',
  "failed to convert javascript value `undefined` into rust type `string`",
  'connection reset',
  "can't reach database server",
];

function prismaCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function prismaMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.toLowerCase();
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message || '').toLowerCase();
  }
  return String(error || '').toLowerCase();
}

export function isTransientPrismaDisconnect(error: unknown): boolean {
  const code = prismaCode(error);
  if (code && TRANSIENT_PRISMA_CODES.has(code)) {
    return true;
  }

  const name = error instanceof Error ? error.name : '';
  if (name === 'PrismaClientInitializationError' || name === 'PrismaClientRustPanicError') {
    return true;
  }

  const message = prismaMessage(error);
  return TRANSIENT_MESSAGE_FRAGMENTS.some(fragment => message.includes(fragment));
}

export function isTransientPrismaUnavailable(error: unknown): boolean {
  const code = prismaCode(error);
  if (code && (TRANSIENT_PRISMA_CODES.has(code) || TRANSIENT_POOL_CODES.has(code))) {
    return true;
  }
  return isTransientPrismaDisconnect(error);
}
