/**
 * Seed: writes the product catalog (src/domain/catalog.ts) to the DB.
 * Idempotent (upsert) — safe to run on every container start.
 * Games are not seeded: the UI creates one with "Новая игра" (or POST /api/games).
 */
import { PrismaClient } from '@prisma/client';
import { PRODUCTS } from '../src/domain/catalog';

const prisma = new PrismaClient();

async function main() {
  for (const p of PRODUCTS) {
    await prisma.product.upsert({ where: { id: p.id }, create: p, update: p });
  }
  console.log(`Seeded ${PRODUCTS.length} products.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
