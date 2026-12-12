import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
export default defineConfig([
    ...next,
    ...ts,
    globalIgnores([
        ".next/**",
        "out/**",
        "generated/prisma/**",
        "next-env.d.ts",
    ]),
]);
