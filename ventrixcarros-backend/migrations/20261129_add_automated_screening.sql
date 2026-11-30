ALTER TABLE jobs
  ADD COLUMN screening_criteria JSON NULL;

ALTER TABLE applications
  ADD COLUMN shortlist_email_status ENUM('not_sent', 'sending', 'sent', 'failed')
    NOT NULL DEFAULT 'not_sent';

UPDATE applications
SET shortlist_email_status = 'sent'
WHERE shortlist_email_sent_at IS NOT NULL;
