CREATE TABLE IF NOT EXISTS subscription_email_events (
  id INT NOT NULL AUTO_INCREMENT,

  subscription_id INT NOT NULL,

  company_id INT NOT NULL,

  payment_id INT NULL,

  email_type ENUM(
    'subscription_expired',
    'renewal_successful'
  ) NOT NULL,

  status ENUM(
    'queued',
    'sending',
    'sent',
    'failed',
    'blocked'
  ) NOT NULL DEFAULT 'queued',

  idempotency_key CHAR(64) NOT NULL,

  recipient_email VARCHAR(255) NOT NULL,

  company_name VARCHAR(150) NOT NULL,

  plan_name VARCHAR(100) NOT NULL,

  expiry_date DATETIME NOT NULL,

  provider_message_id VARCHAR(255) NULL,

  attempt_count INT NOT NULL DEFAULT 0,

  retryable BOOLEAN NOT NULL DEFAULT FALSE,

  next_attempt_at DATETIME NULL,

  last_attempt_at DATETIME NULL,

  last_error VARCHAR(1000) NULL,

  accepted_at DATETIME NULL,

  created_at DATETIME NOT NULL
    DEFAULT CURRENT_TIMESTAMP,

  updated_at DATETIME NOT NULL
    DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),

  UNIQUE KEY uq_subscription_email_idempotency (
    idempotency_key
  ),

  KEY idx_subscription_email_status_retry (
    status,
    next_attempt_at
  ),

  KEY idx_subscription_email_company_status (
    company_id,
    status
  ),

  KEY idx_subscription_email_subscription_type (
    subscription_id,
    email_type
  ),

  CONSTRAINT fk_subscription_email_subscription
    FOREIGN KEY (subscription_id)
    REFERENCES subscriptions(id)
    ON DELETE RESTRICT,

  CONSTRAINT fk_subscription_email_company
    FOREIGN KEY (company_id)
    REFERENCES companies(id)
    ON DELETE RESTRICT,

  CONSTRAINT fk_subscription_email_payment
    FOREIGN KEY (payment_id)
    REFERENCES payments(id)
    ON DELETE RESTRICT

) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;