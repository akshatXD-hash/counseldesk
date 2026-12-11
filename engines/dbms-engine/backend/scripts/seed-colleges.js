import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { connectDB, disconnectDB } from '../config/db.js';
import { loadOfficialColleges, validateOfficialColleges, insertOfficialColleges } from '../seeds/colleges.seed.js';

try {
  const { values } = parseArgs({ options: { write: { type: 'boolean', default: false } } });
  const dataset = await loadOfficialColleges();
  const summary = await validateOfficialColleges(dataset);
  console.log(JSON.stringify({ ...summary, source: dataset.source.notification, mode: values.write ? 'write' : 'validation' }));
  if (values.write) {
    const envFile = new URL('../.env', import.meta.url);
    if (existsSync(envFile)) loadEnvFile(envFile);
    await connectDB();
    console.log(JSON.stringify(await insertOfficialColleges(dataset)));
  } else {
    console.log('Catalogue validated without connecting to MongoDB. Use --write to insert colleges into the configured database.');
  }
} catch (error) {
  if (['INVALID_COLLEGE_SEED', 'COLLEGE_SEED_CONFLICT', 'YEAR_FROZEN'].includes(error.code) || error.code?.startsWith?.('ERR_PARSE_ARGS')) {
    console.error(error.message);
  } else {
    console.error('College seed failed. Check catalogue validity, database configuration and unique identities. Existing college records are not overwritten.');
  }
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
