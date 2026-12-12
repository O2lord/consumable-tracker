-- Lab worksheets: the titles a result can be saved under, set per location (Lab > Worksheets > Settings).
--
--   * A title with a time window is a duty period ("Morning duty" 08:00 to 14:00). A title with no time ("Call") is
--     just a name staff can pick. The Add panel shows them as a dropdown and the day view groups the rows by title.
--   * starts_at_minute and ends_at_minute are minutes after midnight, Lagos time. A window may run past midnight
--     (Night duty: 1200 to 480). Both are set, or both are null.
--   * worksheet_results.title keeps the name as text, so renaming or removing a title here never changes old rows.
--   * A location with no rows here uses the three default duty periods built into lib/worksheets.ts.
--   * Saving the list is allowed by the existing manage_test_catalog permission. No new permission is needed.
-- The statement parts are safe to run again.

create table if not exists consumables.worksheet_titles (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references consumables.locations (id),
  name text not null check (length(btrim(name)) between 1 and 40),
  starts_at_minute integer check (starts_at_minute between 0 and 1439),
  ends_at_minute integer check (ends_at_minute between 0 and 1439),
  sort_order integer not null default 0,
  created_by uuid references consumables.users (id),
  created_at timestamptz not null default now(),
  constraint worksheet_titles_window_check check ((starts_at_minute is null) = (ends_at_minute is null))
);

create unique index if not exists worksheet_titles_location_name_key on consumables.worksheet_titles (location_id, lower(name));
create index if not exists worksheet_titles_location_idx on consumables.worksheet_titles (location_id, sort_order);

-- No policies: the app reads and writes this table through its own database connection, never through the public API.
alter table consumables.worksheet_titles enable row level security;
