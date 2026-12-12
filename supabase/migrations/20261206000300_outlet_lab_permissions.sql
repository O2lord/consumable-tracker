-- Outlet and Lab permissions: the Roles screen now has one card per Outlet and Lab page.
--
--   * view_lab_dashboard  opens Lab > Lab dashboard. Until now that page needed record_results, so every role that
--                         holds record_results keeps the dashboard by getting this too.
--
-- Nobody loses access. Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(
    r.permissions
      || case when 'record_results' = any(r.permissions) then array['view_lab_dashboard'] else array[]::text[] end
  ) as p
);
