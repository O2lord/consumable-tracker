-- Lab > Transfers: the Transfers page opened from the Lab section (receive and request, no Start transfer button).
--
--   * page_lab_transfers turns that sidebar entry on or off per role (Admin > Roles > Lab > Transfers). Like every menu
--     permission it only ever hides the entry: the page still needs the permissions for what it does (view_transfers,
--     dispatch, view_requests, receive), and it needs the Lab section (section_lab) ticked as well.
--   * Every existing role gets it here, so nobody is left without the new entry until an admin unticks it. ADMIN is
--     locked and takes its permissions from the application code; it is updated here only so the stored row matches.
-- Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(r.permissions || array['page_lab_transfers']) as p
);
