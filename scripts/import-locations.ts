import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { parseLocationCsv } from '../src/modules/locations/location-csv.util';

const HELP = `
Import office locations for one company. Never invents coordinates.

Usage:
  pnpm --filter @hrms/api locations:import:dry-run -- --company-id=<uuid> --file=../docs/templates/locations-import.csv
  pnpm --filter @hrms/api locations:import -- --company-id=<uuid> --file=path/to/filled.csv

Required:
  --company-id   Tenant company UUID (do not omit)
  --file         CSV with name,code,latitude,longitude,radius_m,timezone

Optional:
  --dry-run      Validate only; write nothing
  --help
`.trim();

function argValue(flag: string): string | undefined {
  const prefix = `${flag}=`;
  const match = process.argv.slice(2).find(arg => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log(HELP);
    return;
  }

  const dryRun = process.argv.includes('--dry-run');
  const companyId = String(argValue('--company-id') || process.env.COMPANY_ID || '').trim();
  const fileArg = String(argValue('--file') || '').trim();
  if (!companyId) {
    throw new Error('Provide --company-id=<uuid> (or COMPANY_ID). Refusing to guess the tenant.');
  }
  if (!fileArg) {
    throw new Error('Provide --file=path/to/locations.csv');
  }

  const filePath = path.resolve(process.cwd(), fileArg);
  const csv = fs.readFileSync(filePath, 'utf8');
  const parsed = parseLocationCsv(csv);
  if (parsed.issues.length > 0) {
    console.error('CSV validation failed:');
    for (const issue of parsed.issues) {
      console.error(`  line ${issue.line}: ${issue.message}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `${dryRun ? 'Dry run' : 'Import'}: ${parsed.rows.length} office row(s) for company ${companyId}`
  );

  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } },
  });

  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true },
    });
    if (!company) {
      throw new Error(`Company ${companyId} was not found`);
    }

    for (const row of parsed.rows) {
      const existing = await prisma.location.findFirst({
        where: { companyId, code: row.code },
        select: { id: true, name: true },
      });
      console.log(
        `  ${existing ? 'update' : 'create'} ${row.code} ${row.name} lat=${row.latitude} lng=${row.longitude} r=${row.radiusMeters}m fence=${row.geoFenceEnabled}`
      );
      if (dryRun) {
        continue;
      }
      if (existing) {
        await prisma.location.update({
          where: { id: existing.id },
          data: {
            name: row.name,
            latitude: row.geoFenceEnabled ? row.latitude : undefined,
            longitude: row.geoFenceEnabled ? row.longitude : undefined,
            radiusMeters: row.radiusMeters,
            timezone: row.timezone,
            city: row.city,
            state: row.state,
            geoFenceEnabled: row.geoFenceEnabled,
            isActive: true,
          },
        });
      } else {
        await prisma.location.create({
          data: {
            companyId,
            name: row.name,
            code: row.code,
            latitude: row.geoFenceEnabled ? row.latitude : null,
            longitude: row.geoFenceEnabled ? row.longitude : null,
            radiusMeters: row.radiusMeters,
            timezone: row.timezone,
            city: row.city,
            state: row.state,
            geoFenceEnabled: row.geoFenceEnabled,
            country: 'India',
          },
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
