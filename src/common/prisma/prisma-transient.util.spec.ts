import {
  isTransientPrismaDisconnect,
  isTransientPrismaUnavailable,
} from './prisma-transient.util';

describe('prisma-transient.util', () => {
  it('treats closed connections and engine panics as reconnectable', () => {
    expect(isTransientPrismaDisconnect({ code: 'P1017', message: 'Server has closed the connection.' })).toBe(
      true
    );
    expect(
      isTransientPrismaDisconnect(
        new Error('Failed to convert JavaScript value `Undefined` into rust type `String`')
      )
    ).toBe(true);
    expect(
      isTransientPrismaDisconnect(
        Object.assign(new Error('Engine'), { name: 'PrismaClientRustPanicError' })
      )
    ).toBe(true);
  });

  it('does not reconnect unique-constraint or missing-record errors', () => {
    expect(isTransientPrismaDisconnect({ code: 'P2002', message: 'Unique constraint' })).toBe(false);
    expect(isTransientPrismaDisconnect({ code: 'P2025', message: 'Record not found' })).toBe(false);
  });

  it('maps pool timeouts as unavailable but not as a reconnectable disconnect', () => {
    expect(isTransientPrismaDisconnect({ code: 'P2028', message: 'Unable to start a transaction' })).toBe(
      false
    );
    expect(isTransientPrismaUnavailable({ code: 'P2028', message: 'Unable to start a transaction' })).toBe(
      true
    );
    expect(isTransientPrismaUnavailable({ code: 'P2024', message: 'Timed out fetching a new connection' })).toBe(
      true
    );
  });
});
