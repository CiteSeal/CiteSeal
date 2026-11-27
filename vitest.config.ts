import { defineConfig } from 'vitest/config';

// The sync server is its own package with its own dependencies and test run (cd server && npm test).
export default defineConfig({ test: { exclude: ['server/**', 'node_modules/**', 'out/**'] } });
