import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { seedDatabaseIfEmpty, type SimulationSeedMode } from './seedDatabase.js';

async function main() {
  await connectDatabase();
  const force = process.argv.includes('--force');
  const mode: SimulationSeedMode = process.argv.includes('--benchmark') ? 'BENCHMARK' : 'SCRATCH';
  const res = await seedDatabaseIfEmpty(force, mode);
  console.log(res);
  await disconnectDatabase();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
