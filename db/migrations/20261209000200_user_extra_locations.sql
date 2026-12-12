-- More than one location for a person who cannot work at any location.
--
-- Everyone has one home location (users.home_location_id). A role with the work_any_location permission (Supervisor,
-- Admin) can already work anywhere and picks the place in the app bar (users.work_location_id, see
-- 20261023000100_work_location.sql). Every other role used to be fixed to the home location.
--
-- extra_location_ids lists the OTHER locations such a person may work at, besides home. With any, the app bar shows a
-- switcher limited to home plus these, and the choice is kept in work_location_id. For a role that can work anywhere
-- the list is ignored (it is kept, so it comes back if the role changes). Home never needs to be in the list.
--
-- An array rather than a join table, like item_types.lab_ids: it is read with the person's row on every request, so
-- it costs no extra trip to the database. Ids are checked against active locations when an admin saves the list.

alter table consumables.users
  add column extra_location_ids uuid[] not null default '{}'::uuid[];
