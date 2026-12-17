-- Pause marketing templates for one contact after Meta withholds a send
-- (131049 ecosystem cap, 131048 quality, 131056 pair rate).
-- Cleared when the customer messages us. Safe to re-run.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS marketing_hold_until TIMESTAMPTZ;

COMMENT ON COLUMN contacts.marketing_hold_until IS
  'Do not send marketing templates to this contact until this time. Set from WhatsApp errors 131048, 131049, and 131056. Null means no hold.';
