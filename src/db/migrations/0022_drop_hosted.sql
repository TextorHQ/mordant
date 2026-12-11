-- The hosted server is gone (OAuth, OpenID Connect, SCIM, billing), so its tables and columns go with it.
-- Nothing here is read by the code any more.

drop table oidc_handoff;
drop table oidc_login;
drop table scim_resource;
drop table scim_token;
drop table oauth_code;
drop table oauth_client;

alter table agent_grant drop column client_id;
alter table agent_grant drop column client_name;
alter table agent_grant drop column refresh_hash;
alter table agent_grant drop column token_expires_at;

alter table tenant drop constraint tenant_plan_known;
alter table tenant drop column plan;
alter table tenant drop column stripe_customer_id;
alter table tenant drop column stripe_subscription_id;
alter table tenant drop column oidc_org_id;
alter table tenant drop column oidc_connected_by;
alter table tenant drop column oidc_connected_at;

alter table principal drop column issuer;
alter table principal drop column external_sub;
