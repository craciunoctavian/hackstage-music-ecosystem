import "server-only"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "@/generated/prisma/client"

const database = globalThis as unknown as { hackstagePrisma?: PrismaClient }

// Privileged server-side work only. Supabase user JWTs and RLS context are not
// forwarded to this connection; account endpoints intentionally use Supabase.
export function getPrisma() {
  if (!database.hackstagePrisma) {
    const connectionString = process.env.DATABASE_URL?.trim()
    if (!connectionString) throw new Error("Set DATABASE_URL to use the server-side Prisma client.")
    const adapter = new PrismaPg({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    })
    database.hackstagePrisma = new PrismaClient({ adapter })
  }
  return database.hackstagePrisma
}
