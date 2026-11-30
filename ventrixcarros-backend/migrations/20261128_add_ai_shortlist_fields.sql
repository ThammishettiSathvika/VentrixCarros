ALTER TABLE applications
  ADD COLUMN screening_details JSON NULL,
  ADD COLUMN shortlist_email_sent_at DATETIME NULL;
