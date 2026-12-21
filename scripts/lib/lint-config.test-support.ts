import type { ESLint } from 'eslint';

/**
 * The configuration eslint.config.js gives `path`, as the lint tests read their rules from it.
 * ESLint answers undefined for a file its config ignores; a test that reads the rules of such a
 * file would check nothing, so this fails instead.
 */
export async function resolvedConfig(
  eslint: ESLint,
  path: string,
): Promise<ESLint.CalculatedConfig> {
  const config = await eslint.calculateConfigForFile(path);
  if (config === undefined) {
    throw new Error(`${path} is ignored by eslint.config.js, so it has no rules to read`);
  }
  return config;
}
