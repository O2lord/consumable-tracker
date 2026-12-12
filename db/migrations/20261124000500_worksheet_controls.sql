-- Lab worksheets: the Q Control I and II rows at the top of a day (docs/lab-worksheets.md, build step 3).
--
-- A control row has no IN and no patient. entry_kind = 'CONTROL' and the session (ROUTINE or CALL) already exist on
-- worksheet_results; this adds which control it is, 1 (Q Control I) or 2 (Q Control II). A repeat or correction works
-- like any other row: a new row that supersedes the old one.
--
-- Nothing changes for existing rows: all of them are patient rows, which keep control_no null.

alter table consumables.worksheet_results
  add column control_no integer check (control_no in (1, 2));

-- A control row says which control it is; a patient row does not.
alter table consumables.worksheet_results
  add constraint worksheet_results_control_no_for_control
  check ((entry_kind = 'CONTROL') = (control_no is not null));
