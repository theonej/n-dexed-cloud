// The install script for macOS and Linux (install.sh), as /install.sh serves
// it: the download page and the account page show the command that runs it.
// The build copies the script next to this module (package.json).

import { readFileSync } from 'node:fs';

const SCRIPT = readFileSync(new URL('./install.sh', import.meta.url), 'utf8');
const PLACEHOLDER = '@N_DEXED_URL@';

/** The script, downloading from the n-dexed cloud at baseUrl, such as https://example.com. */
export function installScript(baseUrl: string): string {
  // It goes between single quotes in the script.
  if (!/^https?:\/\/[\w.:[\]-]+(\/[\w.~/-]*)?$/.test(baseUrl)) throw new Error(`the install script cannot download from ${JSON.stringify(baseUrl)}`);
  return SCRIPT.replace(PLACEHOLDER, baseUrl.replace(/\/$/, ''));
}

/** The command that downloads the script from siteUrl and runs it with a download code. */
export const installCommand = (siteUrl: string, code: string) => `curl -fsSL ${siteUrl.replace(/\/$/, '')}/install.sh | sh -s -- ${code}`;
