import crypto from "crypto";

const ALGORITHM = "aes-256-cbc";

const IV_LENGTH = 16;

function getKey(): Buffer {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) {
    throw new Error("ENCRYPTION_KEY must be configured to encrypt or decrypt credentials.");
  }

  return crypto
    .createHash("sha256")
    .update(secret)
    .digest();
}

export function encrypt(text: string): string {

  const iv = crypto.randomBytes(IV_LENGTH);

  const cipher = crypto.createCipheriv(
    ALGORITHM,
    getKey(),
    iv
  );

  let encrypted = cipher.update(
    text,
    "utf8",
    "hex"
  );

  encrypted += cipher.final("hex");

  return iv.toString("hex") + ":" + encrypted;
}

export function decrypt(
  encrypted: string
): string {

  const parts = encrypted.split(":");

  const iv = Buffer.from(parts[0], "hex");

  const encryptedText = parts[1];

  const decipher =
    crypto.createDecipheriv(
      ALGORITHM,
      getKey(),
      iv
    );

  let decrypted = decipher.update(
    encryptedText,
    "hex",
    "utf8"
  );

  decrypted += decipher.final("utf8");

  return decrypted;
}
