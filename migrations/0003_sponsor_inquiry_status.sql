-- Lets organizers mark a sponsor inquiry as handled from the admin Submissions page.
-- Additive only: existing rows stay unhandled (NULL).
ALTER TABLE sponsor_inquiries ADD COLUMN handled_at TEXT;
ALTER TABLE sponsor_inquiries ADD COLUMN handled_by TEXT;
