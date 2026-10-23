/**
 * Seeds reference data. Safe to run repeatedly.
 *
 *   npm run db:seed
 *
 * - Categories, with the states where a trade licence is required.
 *   These are a starting point (thresholds simplified) and must be confirmed by the client.
 * - Draft Terms of Service and Privacy Policy from prisma/content/*.md.
 *   Published automatically outside production so signup works in development.
 * - A SUPER_ADMIN from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (if set).
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { PrismaClient, type AustralianState } from '../src/generated/prisma/client';
import { toPgConnection } from '../src/shared/infrastructure/prisma/pg-connection';

const ALL: AustralianState[] = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

const CATEGORIES: Array<{ slug: string; name: string; icon: string; licence: AustralianState[] }> = [
  { slug: 'electrical', name: 'Electrical', icon: 'flash', licence: ALL },
  { slug: 'plumbing-gas', name: 'Plumbing & Gas', icon: 'water', licence: ALL },
  { slug: 'air-conditioning', name: 'Air Conditioning & Refrigeration', icon: 'snow', licence: ALL },
  { slug: 'building-carpentry', name: 'Building & Carpentry', icon: 'hammer', licence: ALL },
  { slug: 'pest-control', name: 'Pest Control', icon: 'bug', licence: ALL },
  { slug: 'painting', name: 'Painting', icon: 'brush', licence: ['NSW', 'QLD', 'WA'] },
  { slug: 'tiling', name: 'Tiling', icon: 'grid', licence: ['NSW', 'QLD'] },
  { slug: 'roofing', name: 'Roofing & Guttering', icon: 'home', licence: ['NSW', 'QLD', 'VIC'] },
  { slug: 'fencing', name: 'Fencing', icon: 'fence', licence: ['NSW', 'QLD'] },
  { slug: 'concreting', name: 'Concreting', icon: 'cube', licence: ['NSW', 'QLD'] },
  { slug: 'landscaping', name: 'Landscaping', icon: 'leaf', licence: ['NSW', 'QLD'] },
  { slug: 'locksmith', name: 'Locksmith', icon: 'key', licence: ['NSW', 'VIC', 'WA', 'SA', 'ACT'] },
  { slug: 'handyman', name: 'Handyman', icon: 'construct', licence: ['NSW', 'QLD'] },
  { slug: 'cleaning', name: 'Cleaning', icon: 'sparkles', licence: [] },
  { slug: 'gardening', name: 'Gardening & Lawn Mowing', icon: 'flower', licence: [] },
  { slug: 'removalists', name: 'Removalists', icon: 'car', licence: [] },
  { slug: 'appliance-repair', name: 'Appliance Repair', icon: 'build', licence: [] },
  { slug: 'furniture-assembly', name: 'Furniture Assembly', icon: 'bed', licence: [] },
];

const LEGAL = [
  { type: 'TERMS_OF_SERVICE' as const, file: 'terms-of-service.md', title: 'Terms of Service' },
  { type: 'PRIVACY_POLICY' as const, file: 'privacy-policy.md', title: 'Privacy Policy' },
];
const LEGAL_VERSION = '0.1-draft';

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_URL or DATABASE_URL must be set');
  const { connectionString } = toPgConnection(url);
  const ca = process.env.DATABASE_SSL_CA_BASE64;
  const ssl =
    process.env.DATABASE_SSL === 'false'
      ? undefined
      : ca
        ? { ca: Buffer.from(ca, 'base64').toString('utf8'), rejectUnauthorized: true }
        : { rejectUnauthorized: false }; // encrypted, unverified: set DATABASE_SSL_CA_BASE64 to verify
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, ssl }) });

  try {
    for (const [i, c] of CATEGORIES.entries()) {
      await prisma.category.upsert({
        where: { slug: c.slug },
        create: { slug: c.slug, name: c.name, icon: c.icon, sortOrder: i * 10, licenceRequiredStates: c.licence },
        update: { name: c.name, icon: c.icon, sortOrder: i * 10, licenceRequiredStates: c.licence },
      });
    }
    console.log(`Categories: ${CATEGORIES.length}`);

    const publish = process.env.NODE_ENV !== 'production';
    for (const doc of LEGAL) {
      const contentMd = readFileSync(join(__dirname, 'content', doc.file), 'utf8');
      await prisma.legalDocument.upsert({
        where: { type_version: { type: doc.type, version: LEGAL_VERSION } },
        create: { type: doc.type, version: LEGAL_VERSION, title: doc.title, contentMd, publishedAt: publish ? new Date() : null },
        update: {},
      });
    }
    console.log(`Legal documents: ${LEGAL.length} (${LEGAL_VERSION}, ${publish ? 'published' : 'draft'})`);

    const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (email && password) {
      if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
      const existing = await prisma.admin.findUnique({ where: { email } });
      if (!existing) {
        await prisma.admin.create({
          data: { email, name: 'Super Admin', role: 'SUPER_ADMIN', passwordHash: await argon2.hash(password, { type: argon2.argon2id }) },
        });
        console.log(`Admin created: ${email}`);
      } else {
        console.log(`Admin exists: ${email} (password unchanged)`);
      }
    } else {
      console.log('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: no admin created');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
