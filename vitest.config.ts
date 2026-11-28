import { defineConfig } from 'vitest/config';

// The server and the website are their own packages with their own dependencies and test runs.
export default defineConfig({ test: { exclude: ['server/**', 'site/**', '**/node_modules/**', 'out/**'] } });
