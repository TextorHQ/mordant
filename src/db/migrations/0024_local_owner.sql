-- The owner of a local copy signs in with a secret that the mordant command keeps beside the database, not with an
-- email and a password. Nothing reads these two columns any more.
alter table principal drop column password_hash;
alter table principal drop column email;
