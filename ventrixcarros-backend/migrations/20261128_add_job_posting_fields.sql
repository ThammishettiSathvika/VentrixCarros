ALTER TABLE jobs
  ADD COLUMN department VARCHAR(100) NULL,
  ADD COLUMN number_of_vacancies INT NOT NULL DEFAULT 1,
  ADD COLUMN qualification TEXT NULL;
