#!/usr/bin/env node
import { createHash, randomBytes, scrypt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SCRYPT_N = 65_536;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

function parseDotEnv(content) {
  const entries = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    entries[key] = value;
  }
  return entries;
}

async function readEnvFile(filePath) {
  try {
    return parseDotEnv(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

function hashPassword(password) {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(
          `scrypt$N=${SCRYPT_N}$r=${SCRYPT_R}$p=${SCRYPT_P}$${salt.toString("hex")}$${derivedKey.toString("hex")}`,
        );
      },
    );
  });
}

function promptHiddenPassword(label) {
  return new Promise((resolve, reject) => {
    if (!input.isTTY) {
      reject(
        new Error(
          "Interactive password prompt requires a TTY. Use --password-file or --link in non-interactive shells.",
        ),
      );
      return;
    }

    output.write(`${label}: `);
    let value = "";
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();

    const cleanup = () => {
      input.removeListener("data", onData);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
    };

    const onData = (chunk) => {
      const text = chunk.toString("utf8");
      for (const ch of text) {
        if (ch === "\u0003") {
          cleanup();
          output.write("\n");
          reject(new Error("Cancelled by user."));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          output.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };

    input.on("data", onData);
  });
}

function parseArgs(argv) {
  const args = {
    help: false,
    email: "",
    passwordFile: "",
    link: false,
    publicUrl: "",
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--link") {
      args.link = true;
    } else if (token === "--email" && argv[i + 1]) {
      args.email = argv[++i];
    } else if (token === "--password-file" && argv[i + 1]) {
      args.passwordFile = argv[++i];
    } else if (token === "--public-url" && argv[i + 1]) {
      args.publicUrl = argv[++i];
    }
  }
  return args;
}

function printHelp() {
  console.log(`OpenBase Host Password Recovery

Usage:
  pnpm run admin:reset-password [options]

Options:
  --email <email>           User email to recover (prompts if omitted)
  --password-file <path>    Read new password from a local file (mode 0600 recommended)
  --link                    Generate a single-use 30-minute /reset-password link instead
  --public-url <url>        Base URL used when printing --link (default: OPENBASE_PUBLIC_URL or http://localhost:3000)
  --help, -h                Show this help message
`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    printHelp();
    return;
  }

  const rootEnv = await readEnvFile(path.join(ROOT_DIR, ".env"));
  const dbEnv = await readEnvFile(
    path.join(ROOT_DIR, "packages", "database", ".env"),
  );
  const databaseUrl =
    process.env.DATABASE_URL?.trim() ||
    dbEnv.DATABASE_URL?.trim() ||
    rootEnv.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Run 'pnpm run env:setup' first.",
    );
  }

  let email = args.email.trim().toLowerCase();
  if (!email) {
    const rl = createInterface({ input, output });
    try {
      email = (await rl.question("User email to recover: "))
        .trim()
        .toLowerCase();
    } finally {
      rl.close();
    }
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid email address is required.");
  }

  const requireFromDatabase = createRequire(
    path.join(ROOT_DIR, "packages", "database", "package.json"),
  );
  const postgres = requireFromDatabase("postgres");
  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 5 });

  try {
    const [user] = await sql`
      SELECT id, account_id, email, role, status
      FROM users
      WHERE email = ${email} AND deleted_at IS NULL
      LIMIT 1
    `;

    if (!user) {
      throw new Error(`No active user account found for ${email}.`);
    }

    if (user.status !== "ACTIVE") {
      throw new Error(
        `User ${email} is currently DISABLED. Re-enable the account before resetting its password.`,
      );
    }

    if (args.link) {
      const plaintextToken = `ob_rst_${randomBytes(32).toString("base64url")}`;
      const tokenHash = createHash("sha256")
        .update(plaintextToken)
        .digest("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MS);

      await sql.begin(async (tx) => {
        await tx`
          UPDATE password_reset_tokens
          SET used_at = ${now}
          WHERE user_id = ${user.id} AND used_at IS NULL
        `;

        await tx`
          INSERT INTO password_reset_tokens (user_id, account_id, token_hash, purpose, expires_at)
          VALUES (${user.id}, ${user.account_id}, ${tokenHash}, 'RESET', ${expiresAt})
        `;

        await tx`
          INSERT INTO audit_logs (account_id, actor_id, actor_type, action, resource, resource_id, changes)
          VALUES (
            ${user.account_id},
            ${user.id},
            'SYSTEM',
            'auth.reset_token_issued_cli',
            'user',
            ${user.id},
            ${JSON.stringify({ email: user.email })}::jsonb
          )
        `;
      });

      const baseUrl = (
        args.publicUrl ||
        process.env.OPENBASE_PUBLIC_URL ||
        rootEnv.OPENBASE_PUBLIC_URL ||
        "http://localhost:3000"
      ).replace(/\/+$/, "");

      console.log("\nOne-time password reset link generated (valid 30 minutes):");
      console.log(
        `  ${baseUrl}/reset-password?token=${encodeURIComponent(plaintextToken)}`,
      );
      console.log(
        "\nThis link is single-use and will revoke all active sessions once completed.",
      );
      return;
    }

    let newPassword = "";
    if (args.passwordFile) {
      newPassword = (await readFile(args.passwordFile, "utf8")).trim();
    } else {
      newPassword = await promptHiddenPassword(
        "New password (min 12 characters)",
      );
      const confirmPassword = await promptHiddenPassword("Confirm new password");
      if (newPassword !== confirmPassword) {
        throw new Error("Passwords do not match.");
      }
    }

    if (
      newPassword.length < MIN_PASSWORD_LENGTH ||
      newPassword.length > MAX_PASSWORD_LENGTH
    ) {
      throw new Error(
        `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
      );
    }

    const passwordHash = await hashPassword(newPassword);
    const now = new Date();

    await sql.begin(async (tx) => {
      await tx`
        UPDATE users
        SET password_hash = ${passwordHash},
            must_change_password = false,
            failed_login_attempts = 0,
            locked_until = NULL,
            updated_at = ${now}
        WHERE id = ${user.id}
      `;

      await tx`
        UPDATE user_sessions
        SET revoked_at = ${now}
        WHERE user_id = ${user.id} AND revoked_at IS NULL
      `;

      await tx`
        UPDATE password_reset_tokens
        SET used_at = ${now}
        WHERE user_id = ${user.id} AND used_at IS NULL
      `;

      await tx`
        INSERT INTO audit_logs (account_id, actor_id, actor_type, action, resource, resource_id, changes)
        VALUES (
          ${user.account_id},
          ${user.id},
          'SYSTEM',
          'auth.password.reset_cli',
          'user',
          ${user.id},
          ${JSON.stringify({ email: user.email })}::jsonb
        )
      `;
    });

    console.log(
      `Password updated for ${user.email}. All existing sessions have been revoked.`,
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
