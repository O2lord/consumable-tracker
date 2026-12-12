-- Dashboard: the dashboard shows the location the person is working at, unless their role may see every location.
--
--   * New permission `dashboard_all_locations` ("See the dashboard for every location", Admin > Roles > General).
--     Without it, the dashboard's counts and charts are for the person's working location only. With it, they cover
--     every location, as the dashboard did before, and the page offers a choice between "All locations" and the
--     working location.
--   * The built-in Store keeper, Supervisor and Auditor get it, so what they see does not change. The Distributor does
--     not: it was already limited to its own location for transfers and is now limited everywhere. ADMIN is locked
--     (its permissions come from the application code) and is updated only so the stored row matches. Custom roles do
--     not have it until an admin ticks it on Admin > Roles.
-- No table changes. Safe to run again.

update consumables.roles
set permissions = array_append(permissions, 'dashboard_all_locations')
where code in ('STORE_KEEPER', 'SUPERVISOR', 'AUDITOR', 'ADMIN')
  and not ('dashboard_all_locations' = any (permissions));
