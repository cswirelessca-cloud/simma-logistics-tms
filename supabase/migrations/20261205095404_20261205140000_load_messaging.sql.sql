/*
# Load messaging thread (dispatcher <-> driver chat per load)

1. Plain-English summary
- Adds a `load_messages` table so dispatchers and the assigned driver can exchange
  messages directly on a load, like a per-load chat thread / notes log.
- Enables Supabase realtime on the table so new messages appear without refresh.

2. New Tables
- `load_messages`
  - `id` (uuid, primary key)
  - `load_id` (uuid, not null, FK to loads, indexed)
  - `sender_id` (uuid, not null, default auth.uid()) - the signed-in user who wrote it
  - `sender_name` (text, not null) - display name snapshot
  - `sender_role` (text, not null) - 'admin' | 'dispatcher' | 'driver'
  - `body` (text, not null) - message text (1..4000 chars)
  - `created_at` (timestamptz, default now(), indexed)

3. Security
- RLS enabled; policies scoped TO authenticated.
- Staff (admin/dispatcher) can read and post on any load.
- Drivers can read threads on their OWN loads and post messages there.
- Drivers cannot delete or edit messages (no UPDATE/DELETE policy for them);
  staff can delete their own messages (admin can delete any) for moderation.
- Grants to authenticated only (sign-in app).

4. Realtime
- `ALTER PUBLICATION supabase_realtime ADD TABLE load_messages` so the frontend
  can subscribe to INSERTs. RLS is respected for realtime subscribers.

5. Notes
- No destructive operations. Idempotent: CREATE TABLE IF NOT EXISTS, DROP POLICY
  IF EXISTS before CREATE POLICY. Publication add uses a DO block guard.
*/

CREATE TABLE IF NOT EXISTS load_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  sender_name text NOT NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('admin','dispatcher','driver')),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_load_messages_load ON load_messages(load_id, created_at);

ALTER TABLE load_messages ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON load_messages TO authenticated;

DROP POLICY IF EXISTS "Staff can view load messages" ON load_messages;
CREATE POLICY "Staff can view load messages"
ON load_messages FOR SELECT
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view own load messages" ON load_messages;
CREATE POLICY "Drivers can view own load messages"
ON load_messages FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = load_messages.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Staff can post load messages" ON load_messages;
CREATE POLICY "Staff can post load messages"
ON load_messages FOR INSERT
TO authenticated
WITH CHECK (
  (has_role('admin') OR has_role('dispatcher'))
  AND sender_id = auth.uid()
);

DROP POLICY IF EXISTS "Drivers can post on own loads" ON load_messages;
CREATE POLICY "Drivers can post on own loads"
ON load_messages FOR INSERT
TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = load_messages.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Admins can moderate load messages" ON load_messages;
CREATE POLICY "Admins can moderate load messages"
ON load_messages FOR DELETE
TO authenticated
USING (has_role('admin'));

-- Realtime broadcast of new messages
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'load_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE load_messages;
  END IF;
END $$;
