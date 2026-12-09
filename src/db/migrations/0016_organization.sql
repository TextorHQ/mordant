-- A tenant on a server that serves many organizations is tied to one organization at the identity provider.
-- An admin of both sides makes the tie, once. Sign-in through the provider then lands in this tenant.
alter table tenant add column oidc_org_id text unique;
alter table tenant add column oidc_connected_by uuid references principal(id) on delete set null;
alter table tenant add column oidc_connected_at timestamptz;

-- A sign-in begun to make that tie remembers the session it began from.
alter table oidc_login add column connect_tenant_id uuid references tenant(id) on delete cascade;
alter table oidc_login add column connect_person_id uuid references principal(id) on delete cascade;
