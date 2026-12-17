import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

// Invalidate stale cached PrismaClient in dev if schema models changed after hot-reload
const cached = globalForPrisma.prisma;
const hasCurrentModels =
  cached !== undefined &&
  typeof (cached as unknown as Record<string, unknown>).user !== "undefined" &&
  typeof (cached as unknown as Record<string, unknown>).settings !== "undefined";

export const prisma = hasCurrentModels ? cached : createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
