alter table tenant add constraint tenant_plan_known check (plan in ('self_hosted', 'free', 'pro', 'team'));
