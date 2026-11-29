#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const ADMIN_SCOPES = [
  "orders:read",
  "orders:write",
  "products:read",
  "products:write",
  "inventory:read",
  "inventory:write",
  "shipments:read",
  "shipments:create",
  "shipments:cancel",
  "integrations:read",
  "integrations:write",
  "api_keys:read",
  "api_keys:write",
  "webhooks:read",
];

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
    const content = await readFile(filePath, "utf8");
    return parseDotEnv(content);
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

async function upsertEnvVar(filePath, key, value) {
  let content = "";
  try {
    content = await readFile(filePath, "utf8");
  } catch (error) {
    if (!(error && typeof error === "object" && error.code === "ENOENT")) {
      throw error;
    }
  }

  const lines = content.length > 0 ? content.split(/\r?\n/) : [];
  const lineIdx = lines.findIndex((l) => l.trim().startsWith(`${key}=`));
  const nextLine = `${key}=${value}`;
  if (lineIdx >= 0) {
    lines[lineIdx] = nextLine;
  } else {
    if (lines.length > 0 && lines[lines.length - 1] !== "") {
      lines.push("");
    }
    lines.push(nextLine);
  }
  await writeFile(filePath, `${lines.join("\n").trimEnd()}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(filePath, 0o600);
}

function generateDevApiKey() {
  return `ob_live_${randomBytes(32).toString("base64url")}`;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const rootEnv = await readEnvFile(path.join(ROOT_DIR, ".env"));
  const dbEnv = await readEnvFile(
    path.join(ROOT_DIR, "packages", "database", ".env"),
  );
  const webEnvPath = path.join(ROOT_DIR, "apps", "web", ".env.local");
  const webEnv = await readEnvFile(webEnvPath);

  const databaseUrl =
    process.env.DATABASE_URL?.trim() ||
    dbEnv.DATABASE_URL?.trim() ||
    rootEnv.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Run 'pnpm run env:setup' first.",
    );
  }

  let devApiKey =
    process.env.OPENBASE_DEV_API_KEY?.trim() ||
    webEnv.OPENBASE_DEV_API_KEY?.trim() ||
    rootEnv.OPENBASE_DEV_API_KEY?.trim();

  let generatedNewKey = false;
  if (!devApiKey) {
    devApiKey = generateDevApiKey();
    generatedNewKey = true;
  }

  const keyPrefix = devApiKey.slice(0, Math.min(devApiKey.length, 14));
  const keyHash = createHash("sha256").update(devApiKey).digest("hex");

  if (dryRun) {
    console.log("Dry run: would seed local-dev account and admin API key.");
    console.log(`  keyPrefix: ${keyPrefix}`);
    console.log(`  scopes:    ${ADMIN_SCOPES.length} admin permissions`);
    return;
  }

  if (generatedNewKey) {
    await upsertEnvVar(webEnvPath, "OPENBASE_DEV_API_KEY", devApiKey);
    console.log(
      "Generated new OPENBASE_DEV_API_KEY and saved to apps/web/.env.local.",
    );
  }

  const requireFromDatabase = createRequire(
    path.join(ROOT_DIR, "packages", "database", "package.json"),
  );
  const postgres = requireFromDatabase("postgres");
  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 5 });

  try {
    await sql`
      INSERT INTO accounts (id, name, slug)
      VALUES ('01900000-0000-7000-8000-000000000001', 'Local Dev', 'local-dev')
      ON CONFLICT (slug) DO NOTHING
    `;

    const [account] = await sql`
      SELECT id FROM accounts WHERE slug = 'local-dev' LIMIT 1
    `;
    if (!account) {
      throw new Error("Failed to resolve local-dev account.");
    }

    await sql`
      INSERT INTO api_keys (id, account_id, name, key_prefix, key_hash, role, scopes)
      VALUES (
        '01900000-0000-7000-8000-000000000002',
        ${account.id},
        'Dev Key',
        ${keyPrefix},
        ${keyHash},
        'admin',
        ${JSON.stringify(ADMIN_SCOPES)}::jsonb
      )
      ON CONFLICT (key_hash) DO UPDATE
      SET scopes = EXCLUDED.scopes,
          role = EXCLUDED.role,
          revoked_at = NULL,
          expires_at = NULL
    `;

    await sql`
      INSERT INTO warehouses (id, account_id, code, name, is_default, is_active)
      SELECT
        '01900000-0000-7000-8000-000000000003',
        ${account.id},
        'MAIN',
        'Main Warehouse',
        true,
        true
      WHERE NOT EXISTS (
        SELECT 1
        FROM warehouses
        WHERE account_id = ${account.id}
          AND deleted_at IS NULL
          AND (is_default = true OR code = 'MAIN')
      )
      ON CONFLICT DO NOTHING
    `;

    console.log(
      `Seeded local-dev account and admin API key (${keyPrefix}...) in PostgreSQL.`,
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
