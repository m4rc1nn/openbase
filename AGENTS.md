<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# OpenBase - Agent Operating System and Repository Guidelines

OpenBase is a self-hosted, open-source multi-channel e-commerce integration platform and order management system (BaseLinker alternative).

---

## Technical Stack at a Glance

- Monorepo: Turborepo + pnpm
- Backend: Fastify microservices + Temporal workflow engine (TypeScript)
- Database: PostgreSQL + Drizzle ORM (UUIDv7 primary keys, zero-downtime migrations)
- Frontend: Next.js 16 + React 19 + Tailwind CSS + TanStack Table v8 / Query v5
- Infrastructure: Single-command self-hosting via Docker Compose (PostgreSQL, Temporal, MinIO)
- Testing: Vitest (unit & integration), Fastify inject (API routes), Temporal TestWorkflowEnvironment (workflows)

---

## Mandatory Agent Operating Directives

### 1. The Cardinal Rule: Never Implement Unsolicited Features

Do NOT jump straight into writing or modifying business features without explicit user confirmation.

- Always follow the cycle: Explore -> Propose Plan and Architecture -> Wait for Approval -> Execute Incrementally.
- When asked a question or given an objective, outline the proposed approach first.

### 2. Prohibition of Emojis

Do NOT use emojis anywhere:

- No emojis in code or comments.
- No emojis in commit messages or branch names.
- No emojis in documentation or rule files.
- No emojis in user responses.

### 3. Mandatory Rule and Documentation Maintenance

Whenever architecture, database schemas, connectors, stack configurations, or services change, the agent MUST immediately update the corresponding rule files in `.agents/rules/` and keep the root `README.md` synchronized to ensure documentation remains 100% synchronized with reality.

### 4. Git Discipline and Safety

- Never commit directly to `main`.
- Before modifying or creating code, verify your active branch (`git branch --show-current`). If on `main`, create a branch: `feat/<name>`, `fix/<name>`, `chore/<name>`.
- Use Conventional Commits: `<type>(<scope>): <summary>` (e.g. `feat(integrations): add InPost tracking activity`).
- See [03-git-workflow.md](.agents/rules/03-git-workflow.md).

### 5. Verification Gates Before Completing Tasks

No task is complete until verified with:

- `pnpm run test` (All unit and integration tests pass)
- `pnpm run check-types` (Zero TypeScript errors)
- `pnpm run lint` (Zero ESLint warnings/errors)
- `pnpm run format` (Prettier clean)

### 6. Operator Usability Acceptance Gate ("50-Year-Old Operator Test")

OpenBase targets solo and small-business merchants. Any UI/UX change to operator workspaces (`/orders`, `/orders/[id]`, `/packing`, `/products`) must pass the "50-Year-Old Operator Test" as a concrete acceptance criterion:

- Clear, non-technical terminology (in both `pl` and `en` locales) with no internal system codes exposed to operators.
- Safe defaults and explicit confirmation/guards on destructive or irreversible actions (cancelling orders/shipments, COD mismatches, marketplace conflicts).
- Primary daily actions (packing queue sorted by dispatch deadline, 100x150 mm label printing, COD/invoice/buyer-message alerts) visible without hunting through menus and readable at 125% display scaling.
- See [06-frontend-architecture.md](.agents/rules/06-frontend-architecture.md) and [10-testing-strategy.md](.agents/rules/10-testing-strategy.md).

---

## Standard Agent Execution Lifecycle

When assigned any objective:

1. Verify Branch: Confirm you are on a feature/fix branch (`git checkout -b feat/<name>`). Never work on `main`.
2. Read Rules: Read the relevant domain documents in `.agents/rules/`.
3. Plan First: Detail the approach, file modifications, and architecture before writing code.
4. Verify Quality: Run test, typecheck, linter, and formatter before reporting completion.
5. Synchronize Rules: If any schema, contract, or architecture changed, update `.agents/rules/`.

---

## Core Architectural Rules (.agents/rules/)

Agents MUST read and adhere to the rules defined in `.agents/rules/`:

1. [01-architecture.md](.agents/rules/01-architecture.md): Monorepo structure, Fastify microservices, Temporal workflow engine, Docker single-command self-hosting.
2. [02-security.md](.agents/rules/02-security.md): AES-256 credential encryption at rest, HMAC webhook signatures, idempotency deduplication, RBAC.
3. [03-git-workflow.md](.agents/rules/03-git-workflow.md): Branch naming rules, Conventional Commits standard, atomic commits.
4. [04-database.md](.agents/rules/04-database.md): PostgreSQL, Drizzle ORM, zero-downtime migrations, required high-throughput indexes.
5. [05-agent-discipline.md](.agents/rules/05-agent-discipline.md): Plan-first requirement, verification gates, no-emoji rule, continuous rule maintenance.
6. [06-frontend-architecture.md](.agents/rules/06-frontend-architecture.md): Next.js 16 + React 19 operator console, TanStack Table v8 virtualization, TanStack Query optimistic updates.
7. [07-microservice-architecture.md](.agents/rules/07-microservice-architecture.md): Fastify microservices, TypeBox validation, RFC 7807 problem details, health probes, graceful shutdown.
8. [08-integration-connectors.md](.agents/rules/08-integration-connectors.md): Marketplace, courier, and invoice connectors with OAuth2 refresh locking, rate limiting, and HMAC webhook ingestion.
9. [09-temporal-workflows.md](.agents/rules/09-temporal-workflows.md): Deterministic workflows, credential protection, saga compensation, activity heartbeating.
10. [10-testing-strategy.md](.agents/rules/10-testing-strategy.md): Vitest unit/integration testing, Fastify inject tests, Temporal TestWorkflowEnvironment, fixture-based connector testing.

---

## Official Community Skills from skills.sh (.agents/skills/)

The `.agents/skills/` directory contains official community skills installed via `skills.sh` (`npx skills add`):

- **[security-and-hardening](.agents/skills/security-and-hardening/SKILL.md):** Vulnerability hardening, OWASP Top 10 mitigation, auth flow auditing, and supply chain security by Addy Osmani.
- **[api-and-interface-design](.agents/skills/api-and-interface-design/SKILL.md):** Clean API boundary design, error ergonomics, and interface contracts by Addy Osmani.
- **[api-design-principles](.agents/skills/api-design-principles/SKILL.md):** REST and GraphQL design principles, idempotent methods, resource modeling, and OpenAPI contracts.
- **[vitest](.agents/skills/vitest/SKILL.md):** Official Vitest fast unit and integration testing framework conventions by Anthony Fu.
- **[tdd](.agents/skills/tdd/SKILL.md):** Test-Driven Development workflow by Matt Pocock.
- **[typescript-advanced-types](.agents/skills/typescript-advanced-types/SKILL.md):** Advanced TypeScript type system features, generics, type-level programming, and inference.
- **[microservices-patterns](.agents/skills/microservices-patterns/SKILL.md):** Distributed system boundaries, event-driven communication, API gateways, and resilience patterns.
- **[fastify-best-practices](.agents/skills/fastify-best-practices/SKILL.md):** Official Fastify architecture and performance patterns by Matteo Collina.
- **[turborepo](.agents/skills/turborepo/SKILL.md):** Official Turborepo monorepo orchestration, pipeline configuration, and caching by Vercel.
- **[docker-patterns](.agents/skills/docker-patterns/SKILL.md):** Containerization best practices, multi-stage builds, and caching strategies.
- **[drizzle-orm-patterns](.agents/skills/drizzle-orm-patterns/SKILL.md):** Standard Drizzle ORM query construction, operators, and schemas.
- **[vercel-react-best-practices](.agents/skills/vercel-react-best-practices/SKILL.md):** Next.js and React 19 performance patterns, bundle optimization, and hydration rules.
- **[vercel-composition-patterns](.agents/skills/vercel-composition-patterns/SKILL.md):** Advanced React component architecture, compound components, and render props.
- **[web-design-guidelines](.agents/skills/web-design-guidelines/SKILL.md):** Web interface guidelines, accessibility audits, and design token consistency.

### Managing Ecosystem Skills (skills.sh):

```bash
pnpm run skills:list   # List active skills
pnpm run skills:find   # Search the skills.sh public registry
pnpm run skills:add    # Install a skill from skills.sh (e.g. npx skills add <owner/repo@skill>)
```
