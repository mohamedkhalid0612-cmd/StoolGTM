# Migration

**Migration status: Not applicable based on the current PRD.**

There is no existing application, database, user base or data store to migrate. PRD v2.2 §7.13 confirms this is a new product.

Two related items are tracked elsewhere and are **not** data migrations:

| Item | Where it is handled |
|------|---------------------|
| The earlier Python-based design (PRD v1) | No code existed. Requirement IDs were kept, so tests and documents still line up. See `README.md` (superseded documents) |
| Agencies' existing spreadsheets and Apollo exports | Handled by the CSV import (FR-IMP-1) and a P1 column-mapping step; tracked in `milestone-02-data-intake` |

If a real migration requirement appears later (for example importing a pilot agency's historic data), it will be raised as a change request and this file will be rewritten to cover current state, target state, mapping, backups, sequencing, rollback, validation, downtime and integrity checks.
