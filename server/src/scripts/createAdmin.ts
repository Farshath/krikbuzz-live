import readline from 'node:readline';
import { disconnectDatabase, getPrismaClient } from '../config/database';
import { hashPassword } from '../utils/password';
import { signupSchema } from '../validators/auth.schema';

function promptVisible(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      reject(
        new Error(
          'Interactive TTY is required for hidden password entry. Provide ADMIN_PASSWORD via environment variable only in an explicit local shell.',
        ),
      );
      return;
    }

    stdout.write(question);
    let value = '';

    const onData = (chunk: Buffer): void => {
      const char = chunk.toString('utf8');

      if (char === '\r' || char === '\n' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        resolve(value);
        return;
      }

      if (char === '\u0003') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
        reject(new Error('Aborted by operator'));
        return;
      }

      if (char === '\u007f' || char === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
        }
        return;
      }

      value += char;
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

/**
 * Explicit local operator script to provision a new ADMIN account.
 * - Never available over HTTP.
 * - Never uses hardcoded credentials.
 * - Never promotes an existing FAN account automatically.
 * - Never prints passwords, hashes, or tokens.
 */
async function createAdmin(): Promise<void> {
  const emailRaw = process.env.ADMIN_EMAIL ?? (await promptVisible('Admin email: '));
  const nameRaw = process.env.ADMIN_NAME ?? (await promptVisible('Admin display name: '));
  const passwordRaw = process.env.ADMIN_PASSWORD ?? (await promptHidden('Admin password (hidden): '));

  const parsed = signupSchema.safeParse({
    email: emailRaw,
    name: nameRaw,
    password: passwordRaw,
  });

  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const msg = first ? `${first.path.join('.')}: ${first.message}` : 'Invalid input';
    throw new Error(`Validation failed — ${msg}`);
  }

  const prisma = getPrismaClient();

  try {
    const existing = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      select: { id: true, role: true },
    });

    if (existing) {
      throw new Error(
        existing.role === 'FAN'
          ? 'An account with this email already exists as FAN. Automatic promotion is disabled.'
          : 'An account with this email already exists.',
      );
    }

    const passwordHash = await hashPassword(parsed.data.password);

    const created = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
        role: 'ADMIN',
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
      },
    });

    console.log('[auth:create-admin] Administrator provisioned successfully.');
    console.log(`[auth:create-admin] ID: ${created.id}`);
    console.log(`[auth:create-admin] Name: ${created.name}`);
    console.log(`[auth:create-admin] Email: ${created.email}`);
    console.log(`[auth:create-admin] Role: ${created.role.toLowerCase()}`);
  } finally {
    await disconnectDatabase();
  }
}

createAdmin().catch((error: unknown) => {
  console.error(
    '[auth:create-admin] Failed:',
    error instanceof Error ? error.message : 'Unknown error',
  );
  process.exitCode = 1;
});
