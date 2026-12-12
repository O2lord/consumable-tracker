-- Lab worksheets: a title on a result row, and duty periods instead of the Routine / Call toggle.
--
-- A book is now one book. Staff can type a title on the results they save (for example "Call", or "Tuesday call"), and the
-- day view groups the rows by the duty period they were entered in, worked out from entered_at in Lagos time:
-- morning duty 08:00-14:00, afternoon duty 14:00-20:00, night duty 20:00-08:00. Nothing is stored for the duty.
--
-- The old session column (ROUTINE or CALL) stays so earlier rows keep their meaning: the app shows a CALL row as titled
-- "Call". New rows leave it at its default.

alter table consumables.worksheet_results
  add column title text check (title is null or char_length(title) between 1 and 40);
