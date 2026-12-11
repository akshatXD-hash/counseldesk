import { hash } from 'bcryptjs';
import { z } from 'zod';
import { connectDB, disconnectDB } from '../config/db.js';
import { checkInitialized } from '../config/check-initialized.js';
import { Admin } from '../models/index.js';
import { password } from '../validation/http.js';

try {
  const input = z.strictObject({ name: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().pipe(z.email()), password }).parse({
    name: process.env.BOOTSTRAP_ADMIN_NAME, email: process.env.BOOTSTRAP_ADMIN_EMAIL, password: process.env.BOOTSTRAP_ADMIN_PASSWORD,
  });
  await connectDB();
  await checkInitialized();
  if (await Admin.exists({ email: input.email })) throw new Error('Account already exists');
  await Admin.create({ name: input.name, email: input.email, passwordHash: await hash(input.password, 12), role: 'SUPER_ADMIN', status: 'ACTIVE' });
  console.log('Administrator created. Remove BOOTSTRAP_ADMIN_PASSWORD from the environment.');
} catch {
  console.error('Administrator creation failed. Check bootstrap fields, database initialization and whether the email already exists. Existing accounts are never overwritten.');
  process.exitCode = 1;
} finally {
  delete process.env.BOOTSTRAP_ADMIN_PASSWORD;
  await disconnectDB();
}
