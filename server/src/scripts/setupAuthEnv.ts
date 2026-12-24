import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * One-time local setup helper that ensures JWT configuration keys exist in server/.env.
 * - Never prints existing or generated secret values.
 * - Never overwrites or regenerates an existing JWT_SECRET.
 * - Never modifies database credentials or other existing variables.
 */
function hasNonEmptyEnvKey(content: string, key: string): boolean {
  const pattern = new RegExp(`^\\s*${key}\\s*=\\s*(.+)\\s*$`, 'm');
  const match = content.match(pattern);
  return Boolean(match && match[1].trim().length > 0);
}

function setupAuthEnv(): void {
  const envPath = path.resolve(__dirname, '../../.env');
  const exists = fs.existsSync(envPath);
  const existingContent = exists ? fs.readFileSync(envPath, 'utf8') : '';

  const additions: string[] = [];

  if (!hasNonEmptyEnvKey(existingContent, 'JWT_SECRET')) {
    const generatedSecret = crypto.randomBytes(48).toString('base64url');
    additions.push(`JWT_SECRET=${generatedSecret}`);
    console.log('[auth:setup-env] Added JWT_SECRET (48 random bytes, value hidden).');
  } else {
    console.log('[auth:setup-env] JWT_SECRET already set; left unchanged.');
  }

  if (!hasNonEmptyEnvKey(existingContent, 'JWT_EXPIRES_IN')) {
    additions.push('JWT_EXPIRES_IN=1h');
    console.log('[auth:setup-env] Added JWT_EXPIRES_IN=1h.');
  } else {
    console.log('[auth:setup-env] JWT_EXPIRES_IN already set; left unchanged.');
  }

  if (!hasNonEmptyEnvKey(existingContent, 'JWT_ISSUER')) {
    additions.push('JWT_ISSUER=krikbuzz-live');
    console.log('[auth:setup-env] Added JWT_ISSUER=krikbuzz-live.');
  } else {
    console.log('[auth:setup-env] JWT_ISSUER already set; left unchanged.');
  }

  if (!hasNonEmptyEnvKey(existingContent, 'JWT_AUDIENCE')) {
    additions.push('JWT_AUDIENCE=krikbuzz-live-users');
    console.log('[auth:setup-env] Added JWT_AUDIENCE=krikbuzz-live-users.');
  } else {
    console.log('[auth:setup-env] JWT_AUDIENCE already set; left unchanged.');
  }

  if (additions.length === 0) {
    console.log('[auth:setup-env] No changes needed.');
    return;
  }

  const separator =
    existingContent.length === 0 ? '' : existingContent.endsWith('\n') ? '\n' : '\n\n';
  const block = `${separator}# Authentication / JWT (generated locally)\n${additions.join('\n')}\n`;

  fs.appendFileSync(envPath, block, { encoding: 'utf8', mode: 0o600 });
  console.log('[auth:setup-env] Updated server/.env safely without modifying existing keys.');
}

setupAuthEnv();
