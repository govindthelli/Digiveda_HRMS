const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
(async () => {
  const keys = ['payroll.run.submit', 'payroll.run.verify', 'payroll.run.pay'];
  for (const key of keys) {
    const perm = await p.permission.findFirst({
      where: { OR: [{ canonicalKey: key }, { code: key }] },
    });
    if (!perm) {
      console.log(key, 'PERMISSION_MISSING');
      continue;
    }
    const grants = await p.rolePermission.findMany({
      where: { permissionId: perm.id },
      include: { role: { select: { code: true } } },
    });
    console.log(key, grants.map(g => g.role.code).sort().join(', ') || '(none)');
  }
  const n = await p.payrollRun.count({ where: { notes: { contains: 'MATRIX-E2E' } } });
  console.log('MATRIX-E2E run count:', n);
  await p.$disconnect();
})();