# Subscription entitlements

The company subscription is the commercial boundary. Every user inherits its
plan; existing roles, designation-level Mira controls and resource ACLs still
restrict access. Plans never grant a role or access to another tenant.

## Administration

Open **Super-admin > Plans** for the live catalogue, then assign a tier in a
company's Subscription tab. Named tiers use the shared `PLAN_TEMPLATES` feature
set, seat cap, storage cap and monthly Mira allowance. Old saved overrides cannot
grant a premium module or suppress an included benefit. Choose Custom for
negotiated features and capacities. Enterprise and Custom support explicit Mira
allocations. There is no implicit unlimited allowance.

Enterprise supports 500+ users: 500 is its default allocation, not a fixed
ceiling. Super-admins can configure a larger agreed active-user cap while
keeping the Enterprise feature set. Account creation and reactivation enforce
that configured cap. Storage remains 100 GB unless a Custom contract is used.

Budget now includes team chat, projects/tasks and expenses in addition to its
existing attendance, leave, employee records, documents and other core modules.
Starter includes Mira with 100 units per user each month. Professional has 100,
Trial has 50. Enterprise and Custom require an explicit allocation.

## Enforcement

- Company create/update APIs normalize features and limits server-side.
- Existing API module gates and sidebar gates consume the same resolved flags.
- Account provisioning and reactivation enforce active-user caps transactionally.
- Mira usage reads the current plan, not the historical usage row's limit. Usage
  already consumed is retained when changing plans. A unit is the existing Mira
  billable turn, not a raw language-model token. Monthly records use UTC, with no
  automatic rollover or purchased overage.
- Both server Blob uploads and browser upload tokens reserve file bytes before
  writing. A shared transaction prevents concurrent uploads overspending the cap.
  The first controlled upload inventories existing tenant Blob objects plus
  current imported media descriptors. Database overhead is not file storage.
- Successful deletion releases accounted bytes idempotently. Browser upload
  reservations remain charged until their token expires, plus a safety margin.
  Later upload requests check the object and reclaim expired unused reservations.
  Uncertain server upload failures remain reserved for reconciliation rather than
  freeing bytes for a write that might still complete.
- Downgrades never delete records or files. A tenant above its new cap cannot add
  seats or upload files until it reduces usage or upgrades.

## Rollout boundaries

No existing company records are migrated by this change. Named-plan entitlements
become authoritative when the updated application is deployed. Review companies
with bespoke saved flags before rollout and move negotiated contracts to Custom.
Imported companies with no plan name retain their explicit limits as Custom.
Unknown nonempty plan names fail closed. This change does not introduce automatic
payment collection, AI top-ups, overage billing or new tax rules.

The earlier commercial PDF predates this revision. This catalogue and code are
the updated implementation; revise the document before using it as a new quote.
