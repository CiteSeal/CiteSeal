import { defineConfig } from 'vitest/config';

// Each test boots an in-memory Postgres and generates an RSA key; on a busy machine that alone can pass the 5 s default.
export default defineConfig({ test: { testTimeout: 30_000 } });
