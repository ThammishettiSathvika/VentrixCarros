CREATE TABLE application_email_events (
  id INT NOT NULL AUTO_INCREMENT,
  application_id INT NOT NULL,
  company_id INT NOT NULL,
  job_id INT NOT NULL,
  requested_by INT NOT NULL,
  email_type ENUM('shortlisted', 'rejected', 'selected') NOT NULL,
  status ENUM('queued', 'sending', 'sent', 'failed', 'blocked')
    NOT NULL DEFAULT 'queued',
  idempotency_key CHAR(64) NOT NULL,
  recipient_email VARCHAR(254) NULL,
  provider_message_id VARCHAR(255) NULL,
  attempt_count INT NOT NULL DEFAULT 0,
  retryable BOOLEAN NOT NULL DEFAULT FALSE,
  next_attempt_at DATETIME NULL,
  last_attempt_at DATETIME NULL,
  last_error VARCHAR(1000) NULL,
  accepted_at DATETIME NULL,
  delivery_status ENUM(
    'pending',
    'delivered',
    'bounced',
    'complained',
    'failed',
    'unknown'
  ) NOT NULL DEFAULT 'pending',
  delivery_event_id VARCHAR(255) NULL,
  delivery_event_type VARCHAR(100) NULL,
  delivery_received_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_application_email_idempotency (idempotency_key),
  UNIQUE KEY uq_application_email_delivery_event (delivery_event_id),
  KEY idx_application_email_company_status (company_id, status, next_attempt_at),
  KEY idx_application_email_application_type (application_id, email_type),
  CONSTRAINT fk_application_email_application
    FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE RESTRICT,
  CONSTRAINT fk_application_email_company
    FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT fk_application_email_job
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE RESTRICT,
  CONSTRAINT fk_application_email_recruiter
    FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
