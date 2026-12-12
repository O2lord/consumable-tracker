-- Lab worksheets: the worksheet's own day code.
--
-- The day view used to show the collection register's day code (T1) read from the linked bottle. A worksheet now numbers
-- its own results as they are entered: the first result entered on a book that day is 1, the next 2, and so on, and the
-- count starts again each Lagos day. The page shows the number with the weekday letter of the row's day (T1, TH14),
-- like the collection register, but the two are unrelated.
--
-- entry_no is stored on the first row of a result; a repeat or correction (a row that supersedes another) keeps the
-- same number, and a voided row keeps its number, so a number is never handed out twice on one book and day.
-- A control row has no number.
--
-- Written to be safe to run again: every step checks before it changes anything.

alter table consumables.worksheet_results
  add column if not exists entry_no integer check (entry_no >= 1);

-- Existing patient results: number the first row of each result in the order entered, per book, location and day.
with roots as (
  select id,
         row_number() over (partition by worksheet_code, location_id, day order by entered_at, id) as n
  from consumables.worksheet_results
  where entry_kind = 'PATIENT' and supersedes_id is null
)
update consumables.worksheet_results r
set entry_no = roots.n
from roots
where r.id = roots.id and r.entry_no is null;

-- Existing repeats take the number of the row they replaced, all the way down the chain.
with recursive chain as (
  select id, entry_no
  from consumables.worksheet_results
  where entry_kind = 'PATIENT' and supersedes_id is null
  union all
  select w.id, c.entry_no
  from consumables.worksheet_results w
  join chain c on w.supersedes_id = c.id
)
update consumables.worksheet_results r
set entry_no = chain.entry_no
from chain
where r.id = chain.id and r.entry_no is null;

-- One first row per number, per book, location and day. Repeats share their original's number, so they are left out.
create unique index if not exists worksheet_results_entry_no_key
  on consumables.worksheet_results (worksheet_code, location_id, day, entry_no)
  where entry_no is not null and supersedes_id is null;
