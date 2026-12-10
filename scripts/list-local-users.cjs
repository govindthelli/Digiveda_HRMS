const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
});
prisma.user
  .findMany({
    where: { email: { contains: 'local.hrms' } },
    select: { email: true, isActive: true, role: { select: { code: true } } },
    take: 20,
  })
  .then(rows => {
    console.log(JSON.stringify(rows, null, 2));
  })
  .finally(() => prisma.$disconnect());