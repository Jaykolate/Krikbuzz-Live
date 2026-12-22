import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { User } from '../models/user.model.js';
import { hashPassword } from './auth.js';

const seedAdmin = async () => {
  const name = (process.env.ADMIN_NAME || 'Match Admin').trim();
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!email || password.length < 8) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) before running seed:admin.');
  }

  await connectDatabase(env.mongodbUri);

  try {
    const existing = await User.findOne({ email });
    if (existing) {
      if (existing.role !== 'admin') {
        existing.role = 'admin';
        await existing.save();
        console.log(`[seed] Promoted existing user ${email} to admin.`);
      } else {
        console.log(`[seed] Admin user ${email} already exists.`);
      }
      return;
    }

    const passwordHash = await hashPassword(password);
    await User.create({
      name,
      email,
      passwordHash,
      role: 'admin',
    });

    console.log(`[seed] Created admin user ${email}.`);
  } finally {
    await disconnectDatabase();
  }
};

seedAdmin().catch((err) => {
  console.error(`[seed] Failed: ${err.message}`);
  process.exit(1);
});
