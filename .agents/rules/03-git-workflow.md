# 03 - Git Workflow & Branching Discipline

## 1. Fundamental Git Rules for Agents

AI agents working on OpenBase must adhere to strict source control discipline.

### Mandatory Safeguards:

1. **Never Commit Directly to `main`:** All changes must originate on a dedicated branch and be merged via Pull Request or explicit user review.
2. **Branch Before Editing:** Before creating or modifying files for a new feature or fix, verify current branch status and create/switch to the appropriate branch.
3. **Clean Working Tree:** Do not leave uncommitted changes, untracked temporary scripts, or dirty working directories.
4. **Atomic Commits:** Each commit must represent a single logical change. Do not bundle unrelated refactors, dependencies, and features into one mega-commit.

---

## 2. Branch Naming Convention

Branches must use lowercase alphanumeric characters with kebab-case descriptors prefixed by the intent:

- `feat/<short-description>`: New functionality, service, or integration (e.g., `feat/inpost-shipx-connector`, `feat/order-table-virtualization`)
- `fix/<short-description>`: Bug fixes and patches (e.g., `fix/allegro-token-refresh`, `fix/drizzle-order-relation`)
- `refactor/<short-description>`: Code restructuring without functional behavior changes (e.g., `refactor/extract-connector-core`)
- `chore/<short-description>`: Tooling, dependencies, turbo config, or CI/CD adjustments (e.g., `chore/bump-temporal-sdk`, `chore/setup-docker-compose`)
- `docs/<short-description>`: Documentation, architecture decision records, or guide updates (e.g., `docs/wms-hardware-integration`)

---

## 3. Conventional Commits Standard

Commit messages must follow the [Conventional Commits](https://www.conventionalcommits.org/) specification:

```
<type>(<scope>): <short imperative description>

[optional longer body explaining 'why' and architectural rationale]

[optional footer, e.g. Closes #123]
```

### Allowed Types:

- `feat`: New user or system capability.
- `fix`: Bug fix.
- `docs`: Documentation only.
- `style`: Formatting, missing semicolons, etc. (no code change).
- `refactor`: Refactoring production code without fixing a bug or adding a feature.
- `perf`: Code change that improves performance.
- `test`: Adding or correcting tests.
- `chore`: Updating build tasks, package manager configs, etc.

### Allowed Scopes:

- `core`: Root monorepo, turbo configs, docker
- `web`: Next.js frontend application
- `gateway`: API gateway service
- `orders`: Order management service
- `inventory`: Inventory and catalog service
- `integrations`: Integration service or connector packages
- `db`: Database schemas, drizzle migrations
- `temporal`: Temporal workflows and worker configurations
- `agents`: Agent rules, skills, and prompts

### Examples:

- `feat(integrations): add InPost ShipX label generation activity`
- `fix(db): add missing index on orders.external_order_id`
- `chore(turbo): enable remote cache for docker builds`
