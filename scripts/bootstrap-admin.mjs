#!/usr/bin/env node
import { randomBytes, scrypt } from "node:crypto";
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
const SETUP_ADVISORY_LOCK_KEY = 7921048321;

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
          "Interactive password prompt requires a TTY. Use --password-file in non-interactive environments.",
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
  const args = { help: false, email: "", passwordFile: "" };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--email" && argv[i + 1]) {
      args.email = argv[++i];
    } else if (token === "--password-file" && argv[i + 1]) {
      args.passwordFile = argv[++i];
    }
  }
  return args;
}

function printHelp() {
  console.log(`OpenBase Headless Initial Admin Bootstrap

Creates the initial administrator account before exposing the web console,
permanently closing /setup.

Usage:
  pnpm run admin:bootstrap [options]

Options:
  --email <email>           Administrator email (prompts if omitted)
  --password-file <path>    Read password from a local file (recommended for automation)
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
      email = (await rl.question("Initial admin email: "))
        .trim()
        .toLowerCase();
    } finally {
      rl.close();
    }
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid administrator email address is required.");
  }

  let password = "";
  if (args.passwordFile) {
    password = (await readFile(args.passwordFile, "utf8")).trim();
  } else {
    password = await promptHiddenPassword("Admin password (min 12 characters)");
    const confirmPassword = await promptHiddenPassword("Confirm admin password");
    if (password !== confirmPassword) {
      throw new Error("Passwords do not match.");
    }
  }

  if (
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }

  const passwordHash = await hashPassword(password);
  const now = new Date();

  const requireFromDatabase = createRequire(
    path.join(ROOT_DIR, "packages", "database", "package.json"),
  );
  const postgres = requireFromDatabase("postgres");
  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 5 });

  try {
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY})`;

      const [setupRow] = await tx`
        SELECT completed_at FROM instance_setup WHERE singleton_key = 'default' LIMIT 1
      `;
      const [existingUser] = await tx`
        SELECT id FROM users WHERE deleted_at IS NULL LIMIT 1
      `;

      if (setupRow?.completed_at || existingUser) {
        throw new Error(
          "OpenBase is already initialized. Use 'pnpm run admin:reset-password' for recovery or /settings/users to add team members.",
        );
      }

      const [existingAccount] = await tx`
        SELECT id FROM accounts WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1
      `;

      let accountId = existingAccount?.id;
      if (!accountId) {
        const [createdAccount] = await tx`
          INSERT INTO accounts (name, slug)
          VALUES ('OpenBase', 'default')
          RETURNING id
        `;
        accountId = createdAccount.id;
      }

      const [createdAdmin] = await tx`
        INSERT INTO users (account_id, email, name, password_hash, role, status, must_change_password)
        VALUES (${accountId}, ${email}, NULL, ${passwordHash}, 'admin', 'ACTIVE', false)
        RETURNING id
      `;

      await tx`
        INSERT INTO instance_setup (singleton_key, completed_at, completed_by_user_id, updated_at)
        VALUES ('default', ${now}, ${createdAdmin.id}, ${now})
        ON CONFLICT (singleton_key) DO UPDATE
        SET completed_at = EXCLUDED.completed_at,
            completed_by_user_id = EXCLUDED.completed_by_user_id,
            updated_at = EXCLUDED.updated_at
      `;

      await tx`
        INSERT INTO audit_logs (account_id, actor_id, actor_type, action, resource, resource_id, changes)
        VALUES (
          ${accountId},
          ${createdAdmin.id},
          'SYSTEM',
          'setup.completed_cli',
          'instance_setup',
          ${accountId},
          ${JSON.stringify({ adminEmail: email })}::jsonb
        )
      `;
    });

    console.log(
      `Initial administrator account created for ${email}. /setup is now permanently closed.`,
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
