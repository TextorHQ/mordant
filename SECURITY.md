# Security policy

Mordant stores private memory for people and their agents. We treat security reports as the highest priority.

## Report a vulnerability

**Do not open a public issue.** Use GitHub's private reporting:
<https://github.com/TextorHQ/mordant/security/advisories/new>

Please include what an attacker can do, the steps to reproduce, and the version or commit. We will confirm within 3 working days and aim to fix critical issues within 14 days. We will credit you in the advisory unless you ask us not to.

## In scope

Especially:

- An agent recalling a memory that any viewer should not see (audience, source or grant bypass).
- Learning that a hidden memory exists (different answers for missing and forbidden).
- Token or session theft, grant escalation, tenant crossover.
- Tampering with the ledger without the ledger check (`GET /v1/admin/ledger/verify`) noticing.

## Supported versions

Before 1.0, only the latest release gets fixes.
