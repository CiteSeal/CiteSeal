import { defineConfig } from 'vitest/config';

// The server and the website are their own packages with their own dependencies and test runs. Worktrees that
// assistants make under .claude, and the copy the screenshot script makes, hold copies of these tests: not run here.
export default defineConfig({
  test: { exclude: ['server/**', 'site/**', '**/node_modules/**', 'out/**', '.claude/**', '.screens/**'] },
});
