import bcrypt from "bcryptjs";

const COST = 12;

export const PASSWORD_MIN_LENGTH = 12;

/** Returns an error message, or null if the password is acceptable. */
export function validatePasswordStrength(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > 128) return "Password must be at most 128 characters.";
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) return "Use at least three of: lower-case, upper-case, numbers, symbols.";
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// A valid hash of a random string, used to keep login timing constant when the
// email does not exist (prevents account enumeration by timing).
export const DUMMY_HASH = "$2b$12$FJbUuO1M2h7ZlQTLh7HTOe.zqCiq19EHMIrdp/nfYegW78xxI9Fua";
