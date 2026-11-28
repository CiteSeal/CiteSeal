-- A document the desktop app made from another one, such as the plain-text version of a file read by OCR.
-- JSON: { evidenceId, sha256, method, engine }. NULL for documents acquired from a source.
ALTER TABLE evidence ADD COLUMN derived_from text;
