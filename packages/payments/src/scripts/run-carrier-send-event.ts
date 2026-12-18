import { getPrismaClient } from '@shopnetic/db';
import { runCarrierSendEvent } from './carrier-send-event.js';

const prisma = getPrismaClient();
void runCarrierSendEvent({
  argv: process.argv.slice(2),
  env: process.env,
  prisma,
  write: (line) => process.stdout.write(`${line}\n`),
})
  .then((code) => {
    process.exitCode = code;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
