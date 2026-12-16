CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  in_app_enabled boolean NOT NULL DEFAULT true,
  email_enabled boolean NOT NULL DEFAULT true,
  sms_enabled boolean NOT NULL DEFAULT false,
  push_enabled boolean NOT NULL DEFAULT false,
  assignment_events boolean NOT NULL DEFAULT true,
  status_events boolean NOT NULL DEFAULT true,
  deadline_events boolean NOT NULL DEFAULT true,
  compliance_events boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own notification preferences" ON notification_preferences;
CREATE POLICY "Users can manage own notification preferences" ON notification_preferences
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS notification_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','sms','push')),
  event_type text NOT NULL,
  subject text,
  body text NOT NULL,
  destination text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS notification_jobs_pending_idx
  ON notification_jobs(status, created_at);

ALTER TABLE notification_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notification jobs" ON notification_jobs;
CREATE POLICY "Users can view own notification jobs" ON notification_jobs
  FOR SELECT TO authenticated
  USING (recipient_id = auth.uid());

CREATE OR REPLACE FUNCTION ensure_notification_preferences()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO notification_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS create_notification_preferences ON auth.users;
CREATE TRIGGER create_notification_preferences
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION ensure_notification_preferences();

INSERT INTO notification_preferences (user_id)
SELECT id FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION audit_load_related_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
  v_driver_id uuid;
  v_action text;
  v_entity text;
  v_entity_id text;
  v_details jsonb;
BEGIN
  IF TG_TABLE_NAME = 'load_messages' THEN
    v_load_id := NEW.load_id;
    v_entity := 'load_message';
    v_entity_id := NEW.id::text;
    v_action := 'message_posted';
    v_details := jsonb_build_object('load_id', NEW.load_id, 'sender_role', NEW.sender_role);
  ELSIF TG_TABLE_NAME = 'load_expenses' THEN
    v_load_id := NEW.load_id;
    v_entity := 'load_expense';
    v_entity_id := NEW.id::text;
    v_action := 'expense_added';
    v_details := jsonb_build_object(
      'load_id', NEW.load_id,
      'expense_type', NEW.expense_type,
      'amount', NEW.amount
    );
  ELSE
    v_load_id := NEW.load_id;
    v_entity := 'document';
    v_entity_id := NEW.id::text;
    v_action := 'document_uploaded';
    v_details := jsonb_build_object(
      'load_id', NEW.load_id,
      'doc_type', NEW.doc_type,
      'verified', NEW.verified
    );
  END IF;

  SELECT driver_id INTO v_driver_id
  FROM loads
  WHERE id = v_load_id;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (v_action, v_entity, v_entity_id, COALESCE(v_details, '{}'::jsonb));

  INSERT INTO operation_events (
    load_id,
    driver_id,
    event_type,
    message,
    metadata,
    actor_id
  )
  VALUES (
    v_load_id,
    v_driver_id,
    v_action,
    CASE
      WHEN TG_TABLE_NAME = 'load_messages' THEN 'A load message was posted'
      WHEN TG_TABLE_NAME = 'load_expenses' THEN 'A trip expense was added'
      ELSE 'A load document was uploaded or changed'
    END,
    COALESCE(v_details, '{}'::jsonb),
    auth.uid()
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_load_message_insert ON load_messages;
CREATE TRIGGER audit_load_message_insert
AFTER INSERT ON load_messages
FOR EACH ROW
EXECUTE FUNCTION audit_load_related_changes();

DROP TRIGGER IF EXISTS audit_load_expense_insert ON load_expenses;
CREATE TRIGGER audit_load_expense_insert
AFTER INSERT ON load_expenses
FOR EACH ROW
EXECUTE FUNCTION audit_load_related_changes();

DROP TRIGGER IF EXISTS audit_document_insert ON documents;
CREATE TRIGGER audit_document_insert
AFTER INSERT OR UPDATE OF doc_type, verified, file_url ON documents
FOR EACH ROW
EXECUTE FUNCTION audit_load_related_changes();

CREATE OR REPLACE FUNCTION notify_load_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipient uuid;
  v_recipient_email text;
  v_event_type text;
  v_message text;
  v_pref notification_preferences%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_event_type := 'load.created';
    v_message := 'Load ' || NEW.load_number || ' was created';
  ELSE
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      v_event_type := 'load.status_changed';
      v_message := 'Load ' || NEW.load_number || ' changed to ' || NEW.status;
    ELSE
      v_event_type := 'load.assigned';
      v_message := 'Load ' || NEW.load_number || ' was assigned to you';
    END IF;
  END IF;

  INSERT INTO operation_events (
    load_id,
    driver_id,
    event_type,
    message,
    metadata,
    actor_id
  )
  VALUES (
    NEW.id,
    NEW.driver_id,
    v_event_type,
    v_message,
    jsonb_build_object(
      'load_number', NEW.load_number,
      'status', NEW.status,
      'old_status', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END
    ),
    auth.uid()
  );

  IF NEW.driver_id IS NOT NULL THEN
    SELECT d.user_id INTO v_recipient
    FROM drivers d
    WHERE d.id = NEW.driver_id;

    IF v_recipient IS NOT NULL THEN
      SELECT * INTO v_pref
      FROM notification_preferences
      WHERE user_id = v_recipient;

      IF v_pref.in_app_enabled
         AND (
           (v_event_type = 'load.assigned' AND v_pref.assignment_events)
           OR (v_event_type = 'load.status_changed' AND v_pref.status_events)
           OR v_event_type = 'load.created'
         ) THEN
        INSERT INTO notifications (
          recipient_id,
          title,
          body,
          link,
          metadata
        )
        VALUES (
          v_recipient,
          CASE WHEN v_event_type = 'load.status_changed' THEN 'Load status updated' ELSE 'Load assigned' END,
          v_message,
          '/dispatch',
          jsonb_build_object('load_id', NEW.id, 'event_type', v_event_type)
        );
      END IF;

      IF v_pref.email_enabled
         AND (
           (v_event_type = 'load.assigned' AND v_pref.assignment_events)
           OR (v_event_type = 'load.status_changed' AND v_pref.status_events)
         ) THEN
        SELECT email INTO v_recipient_email
        FROM auth.users
        WHERE id = v_recipient;

        IF v_recipient_email IS NOT NULL THEN
          INSERT INTO notification_jobs (
            recipient_id,
            channel,
            event_type,
            subject,
            body,
            destination,
            payload
          )
          VALUES (
            v_recipient,
            'email',
            v_event_type,
            'Simma Logistics: ' || NEW.load_number,
            v_message,
            v_recipient_email,
            jsonb_build_object('load_id', NEW.id, 'load_number', NEW.load_number)
          );
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION queue_deadline_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  INSERT INTO notification_jobs (
    recipient_id,
    channel,
    event_type,
    subject,
    body,
    destination,
    payload
  )
  SELECT
    d.user_id,
    'email',
    'deadline.pod_due',
    'Simma Logistics: POD deadline',
    'Load ' || l.load_number || ' requires POD follow-up.',
    u.email,
    jsonb_build_object('load_id', l.id, 'load_number', l.load_number)
  FROM loads l
  JOIN drivers d ON d.id = l.driver_id
  JOIN auth.users u ON u.id = d.user_id
  JOIN notification_preferences p ON p.user_id = d.user_id
  WHERE l.status = 'Delivered'
    AND p.email_enabled
    AND p.deadline_events
    AND NOT EXISTS (
      SELECT 1
      FROM notification_jobs j
      WHERE j.recipient_id = d.user_id
        AND j.event_type = 'deadline.pod_due'
        AND j.payload->>'load_id' = l.id::text
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION queue_deadline_notifications() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION queue_deadline_notifications() TO authenticated;
