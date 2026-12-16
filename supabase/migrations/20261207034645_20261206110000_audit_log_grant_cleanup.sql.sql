/*
# Cleanup: audit log grants and trigger function exposure

1. Security fixes
- `audit_log` was created in the same migration AFTER the blanket anon revokes
  ran, so it kept Postgres' default anon grants. This revokes ALL privileges
  from anon on audit_log (the app requires sign-in; staff read via RLS).
- `create_profile_on_signup` is only invoked by the auth trigger, never called
  by clients. EXECUTE is now revoked from authenticated as well (PUBLIC and
  anon were already revoked), leaving zero direct-call surface.

2. Notes
- The remaining advisor warnings about SECURITY DEFINER functions executable
  by `authenticated` are intentional: those are the app's RPC endpoints
  (driver steps, invoicing, settlements, account management). Each one checks
  the caller's role inside the function via has_role().
*/
REVOKE ALL ON audit_log FROM anon;

REVOKE EXECUTE ON FUNCTION create_profile_on_signup() FROM authenticated;
