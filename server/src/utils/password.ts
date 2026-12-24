import argon2 from 'argon2';

/**
 * OWASP-recommended Argon2id baseline parameters for password hashing:
 * - type: Argon2id (hybrid resistance to GPU & side-channel attacks)
 * - memoryCost: 19 MiB (19456 KiB)
 * - timeCost: 2 iterations
 * - parallelism: 1 thread
 */
const ARGON2_OPTIONS: argon2.HashOptions & { raw: false } = {
  type: 2, // argon2id (matches argon2.argon2id)
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  raw: false,
};

/**
 * Asynchronously hashes a plaintext password with Argon2id and a unique random salt.
 * Never trims or truncates the password.
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

/**
 * Asynchronously verifies a candidate password against a stored Argon2id hash.
 * Returns false if the hash is malformed or verification fails.
 */
export async function verifyPassword(
  passwordHash: string,
  candidatePassword: string,
): Promise<boolean> {
  try {
    return await argon2.verify(passwordHash, candidatePassword);
  } catch {
    return false;
  }
}
