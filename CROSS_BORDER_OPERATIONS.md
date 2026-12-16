# Cross-border dispatch operations

## What the workflow enforces

- Dispatcher booking is an explicit action after broker acceptance. A verified Rate Confirmation stored in the private load-documents bucket is required. Booking records the dispatcher, acceptance time, and an audit event. Drivers cannot start pickup while a load is still quoted.
- Drivers use the same sign-in page as staff. New accounts start with Driver access; an admin links the account to a fleet driver record in Accounts and dispatch assigns loads to that record. Driver accounts see the assigned-load view only; admin driver preview is read-only.
- Load lifecycle: Quoted → Booked → At Pickup → In Transit → Delivered for domestic loads. Cross-border loads progress through At Pre-Border Stop → At Border → Crossed Border before Delivered. Delivery remains visible until dispatch verifies the Signed POD; that verification advances the load to POD Uploaded for billing, then invoicing advances it to Invoiced.
- The dispatch map shows active load stops and assigned drivers with load status, corridor, truck unit, route endpoints, ETA, GPS timestamp, and accuracy. Save latitude and longitude on load stops to place them on the map; the app does not send shipment locations to a third-party geocoder. Dispatchers can filter by status, carrier, and driver. Locations older than five minutes are marked stale; loads without a GPS point or stop coordinates are listed separately. Stop-to-stop lines are schematic, not turn-by-turn routing.
- Driver GPS sharing starts only while an assigned load is at pickup, in transit, at the pre-border stop, at the border, or crossed. Drivers are informed in their view, and database policies restrict GPS submissions to their own driver record and an assigned load in an eligible status. Browser tracking is not guaranteed while the page is backgrounded or closed.
- Complete and verify the carrier packet before approving cross-border readiness. Store dispatch agreements, POAs, authority records, insurance, SCAC/carrier codes, eManifest contact/authorization, and barcode process. Do not store portal passwords.
- Booking requires an approved carrier, recorded commodity permissions, customs broker and port, border-delay terms, and a pre-border stop. Domestic loads require a known carrier home country and matching jurisdiction.
- Drivers upload the BOL, commercial invoice, and barcode photo before departure. Dispatch verifies documents and records customs-entry and ACE/ACI eManifest statuses separately. The normal workflow blocks border progression until both are accepted.
- A system admin can use the reason-required clearance-gate override from Cross-Border Ops. It is limited to the two border transitions, requires verified documents and barcode details, and writes an audit record. It does not file customs entries or manifests or establish legal compliance.
- Record secondary inspections and holds with their start/end times. Message templates are editable. Email delivery uses the configured Resend provider and stores attempt/status details.
- Carrier billing packets require verified Rate Confirmation, BOL, and POD, and include only approved detention/lumper receipts. Admins/dispatchers can approve those expenses only when a receipt is attached. Packets are stored privately and emailed using expiring links.
- Weekly dispatch-fee invoices group POD-uploaded loads by their delivery date, carrier, and currency. Choose a Monday for the invoice week; the period end is Sunday.
- Voiding an unpaid invoice or settlement requires a reason, records the actor and timestamp, and retains the voided financial record. Paid records cannot be voided. Loads return to POD Uploaded for correction/reissue only when they are not attached to another active financial record.
- Voiding a driver settlement also makes its non-broker-reimbursable expenses eligible for a corrected settlement; broker-reimbursable expenses remain separate.

## GPS location retention

The secure `purge_old_gps_positions` database function defaults to retaining 90 days of location history and accepts only retention periods from 30 to 365 days. Confirm the retention period against applicable company and legal requirements. The function is executable only by `service_role`; configure a trusted server-side scheduler to call it regularly (for example, nightly). Never call it from the browser. The local Supabase stack does not schedule this automatically.

## Local setup and migrations

The app uses the local Supabase-compatible stack configured in `.env`. Start that stack, then apply migrations locally:

```powershell
npx supabase start
npx supabase migration up
npx supabase db query --file supabase/tests/production_readiness_smoke.sql
npx supabase db lint --schema public --fail-on error
npm run typecheck
npm run build
```

`supabase migration up` targets the local stack unless `--remote` is explicitly supplied. Do not run `supabase db reset` against a database containing data; it recreates the local database and can erase records.

## Email delivery configuration

For local Edge Function development, create an untracked `supabase/functions/.env` with:

```text
RESEND_API_KEY=your-provider-key
RESEND_FROM=Simma Logistics <dispatch@example.com>
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

Then run:

```powershell
npx supabase functions serve cross-border-email
```

For a VPS deployment, set `RESEND_API_KEY`, `RESEND_FROM`, and `CORS_ALLOWED_ORIGINS` in the Edge Function runtime's secret/environment configuration. Use the exact HTTPS origin(s) of the web application, with no trailing paths. These values are required; the function does not fall back to a test sender. Never put provider or service-role credentials in frontend variables or commit them.

The notification-dispatch function is server-to-server only. Invoke it from a trusted scheduler using the service-role bearer token; never call it from the browser. Email status `sent` means the provider accepted the request, not that the recipient's mail server delivered it. If provider acceptance succeeds but the status update fails, the record remains `sending`; reconcile provider events before retrying to avoid duplicate email. The database smoke script is rollback-only and requires seeded local/staging data; do not point it at production.

Only the Customs broker documents template attaches verified BOL, Commercial Invoice, and barcode-photo links. Other operational emails have no automatic attachments. Billing packet email sends a private link that expires after 24 hours. Before sending, verify the recipient; include sensitive driver details only when necessary and authorized.

## Production deployment and release gate

The development stack is not a production deployment. For the VPS, deploy a supported self-hosted Supabase stack and the built Vite application behind HTTPS. Do not expose Postgres directly to the public internet; route web/API traffic through a TLS-terminating reverse proxy and restrict administrative access.

Before the first live load:

1. Provision production-only Supabase/Postgres and object storage. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at frontend build time; keep service-role keys, database passwords, and Resend credentials only in server-side secret storage.
2. Apply reviewed migrations in order to a staging copy, then production. Do not use `supabase db reset` against production data. Confirm private storage buckets, RLS policies, function authorization, and a least-privilege admin/dispatcher/driver account for each role.
3. Configure HTTPS, DNS, authentication redirect URLs, SMTP/email sender verification, `CORS_ALLOWED_ORIGINS`, log retention, uptime/error monitoring, and alerting. Confirm the installed Supabase version and security updates are maintained.
4. Back up both Postgres and stored documents/objects to encrypted off-host storage. Perform a restore into an isolated environment and verify the restored application, database, and document links before relying on the backups.
5. Run the pilot checklist below in staging with test carriers and test documents. Confirm no demo users, sample records, test email destinations, or placeholder document links are present in production.
6. Pilot with a small number of authorized carriers and dispatchers. Confirm written operational procedures for clearance decisions, account recovery, incident response, and manual email reconciliation.

Do not treat a successful build or domestic workflow test as production signoff. The system records verified ACE/ACI clearance decisions; it does not file customs entries or manifests or independently determine legal compliance.

## Pilot checklist

Before using this for live dispatch, test both directions (US to Canada and Canada to US), domestic cabotage rejection, missing/expired carrier records, missing documents, rejected/held clearances, admin override auditing, failed email/retry, duplicate-send protection, invoice/settlement void and reissue, and incomplete billing packets. Pilot with a small set of dispatchers and carriers, confirm backup/restore procedures, and verify all compliance decisions with the responsible carrier and customs professionals.
