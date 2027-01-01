# 05 - Agent Operating Discipline and Governance

## 1. Cardinal Rule: Plan and Confirm Before Building

Do not implement unsolicited features, business logic, or architectural modifications without prior explicit user confirmation.

Operating Protocol:

1. Explore and Inspect First: Read existing interfaces, rules, schemas, and configurations before proposing changes.
2. Propose Plan: Outline the architectural approach, affected files, dependencies, and risks.
3. Wait for User Approval: Proceed only after confirmation.
4. Execute Incrementally: Deliver working, verified increments.

---

## 2. Prohibition of Emojis

Do not use emojis under any circumstances:

- No emojis in source code.
- No emojis in code comments.
- No emojis in commit messages or pull request titles/descriptions.
- No emojis in documentation or rule files.
- No emojis in agent responses and user communication.

All documentation and communication must be professional, clean, and plain-text standard.

---

## 3. Mandatory Rule and Documentation Maintenance (Always Keep Rules and README Up-to-Date)

The rules in `.agents/rules/` and the root `README.md` are the authoritative sources of truth for OpenBase.
Whenever any of the following occur:

- A new architectural decision, service, or pattern is introduced,
- A database schema principle, dependency, or configuration changes,
- A new integration or service pattern is established,
- The user clarifies or amends a project standard,

The agent is required to immediately update the corresponding document in `.agents/rules/` and keep the root `README.md` synchronized so that documentation never drifts from reality.

---

## 4. Skills Standard: skills.sh Only

The `.agents/skills/` directory is reserved strictly for third-party, community-maintained skills installed via the `skills.sh` registry (`npx skills add`).

- Do not create custom or proprietary skills inside `.agents/skills/`.
- All repository-specific domain logic, microservice patterns, and technical playbooks must live inside `.agents/rules/`.

---

## 5. Verification Gates Before Task Completion

No task is considered complete until verified with:

- `pnpm run test` (All unit and integration tests pass)
- `pnpm run check-types` (Zero TypeScript errors)
- `pnpm run build` (All packages and apps build cleanly via tsup)
- `pnpm run lint` (Zero strict `typescript-eslint` errors or warnings; no `any`, no `!` non-null assertions, no `as` type assertions in `src/`)
- `pnpm run format` (Prettier clean)
- No code stubs, placeholder comments, or unverified shortcuts.

---

## 6. Strict Type Safety and Boundary-Only Defensive Coding

Treat untrusted inputs (external HTTP API responses, webhooks, request bodies, environment variables) strictly at system boundaries using TypeBox (`createSchemaValidator`) and explicit narrowing parsers (`parseX(raw: string): KnownUnion | null`).

Once data crosses the validated boundary into internal domain or mapper code, rely on TypeScript's static types instead of redundant defensive code:

- **Exhaustive Lookup Maps:** Never type lookup tables over known unions as `Record<string, V>`; use `Readonly<Record<KnownUnion, V>>` so TypeScript enforces compile-time exhaustiveness.
- **Exhaustive `switch` Statements:** Never add catch-all `default:` branches to `switch` statements over closed internal enums or validated union literals (`OrderStatus`, `IntegrationType`, narrowed provider status unions).
- **No Redundant Fallbacks on Required Schema Fields:** Never add `??` fallback values, optional chaining (`?.`), or `Number.isFinite` guards on fields already guaranteed by required TypeBox schemas. Keep optional/nullable checks strictly for fields that are genuinely optional or nullable in the external contract.
