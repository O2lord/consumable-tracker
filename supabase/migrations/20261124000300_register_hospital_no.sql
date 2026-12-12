-- Registers: the patient's hospital number (MRN), so the details pop-up can use it as its heading.
--
-- Copied at the moment of issue, like the rest of the row, and copied again to the collection row. ENCRYPTED by the
-- app ("enc:v1:...", contexts in ENC_CONTEXT in server/db/schema.ts), the same as the MRN in links and
-- investigation_imports. There is deliberately no blind index: the registers are read by day and searched in the app.
--
-- Nullable, with no backfill: a row written before this column has none. The app reads the number for such a row from
-- the bottle's links, so older rows still show it for as long as those links exist.

alter table consumables.issue_register_entries add column patient_hospital_no text;
alter table consumables.collection_register_entries add column patient_hospital_no text;
