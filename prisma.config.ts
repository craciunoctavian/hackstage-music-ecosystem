import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
    schema: "prisma/schema.prisma",
    migrations: {
        path: "prisma/migrations",
    },
    datasource: {
        // Client generation/builds do not need a live database or credentials.
        url: process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim(),
    },
});
