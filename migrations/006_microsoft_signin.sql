-- Sign-in moved to Microsoft. People are switched off rather than deleted, so the
-- record of who ticked, costed or changed something keeps their name.
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
