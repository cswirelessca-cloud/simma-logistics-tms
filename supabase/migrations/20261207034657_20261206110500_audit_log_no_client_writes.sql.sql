/*
# Audit log: client writes revoked

1. Security fixes
- Revokes INSERT, UPDATE, DELETE and TRUNCATE on audit_log from authenticated.
  The audit trail is written exclusively by the SECURITY DEFINER finance and
  account functions; no client, staff or otherwise, can forge or erase history.
- SELECT stays granted with a staff-only RLS policy on top.

2. Notes
- No application code writes to audit_log directly, so nothing breaks.
*/
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit_log FROM authenticated;
