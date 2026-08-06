import {
  cleanupLiveCoverageData,
  disconnectLiveCoverageData,
  seedLiveCoverageData,
} from './live-coverage-data';

async function main() {
  const cleanupOnly = process.argv.includes('--cleanup');

  if (cleanupOnly) {
    await cleanupLiveCoverageData();
    return;
  }

  await seedLiveCoverageData();
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectLiveCoverageData();
  });
