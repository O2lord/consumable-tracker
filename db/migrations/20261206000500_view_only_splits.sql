-- The second batch of view-only splits on the Roles screen. Nobody loses access: each new permission goes to every role
-- that already held the one it was split from.
--
--   * view_transfers     see the outgoing transfers and open one, read-only. Was part of dispatch.
--   * view_returns       see the Return page, read-only. Was part of return.
--   * view_worksheets    see the worksheets and each day's results, read-only. Was part of record_results.
--   * view_item_types    see the item types, read-only. Was part of manage_item_types.
--   * view_test_catalog  see the test catalog, read-only. Was part of manage_test_catalog.
--   * view_users, view_roles, view_locations, view_par_levels, view_void_reasons, view_policies
--                        see the Admin page read-only. Each was part of the manage_ permission of the same name
--                        (view_par_levels from manage_par_levels, view_policies from manage_policies, and so on).
--
-- Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(
    r.permissions
      || case when 'dispatch' = any(r.permissions) then array['view_transfers'] else array[]::text[] end
      || case when 'return' = any(r.permissions) then array['view_returns'] else array[]::text[] end
      || case when 'record_results' = any(r.permissions) then array['view_worksheets'] else array[]::text[] end
      || case when 'manage_item_types' = any(r.permissions) then array['view_item_types'] else array[]::text[] end
      || case when 'manage_test_catalog' = any(r.permissions) then array['view_test_catalog'] else array[]::text[] end
      || case when 'manage_users' = any(r.permissions) then array['view_users'] else array[]::text[] end
      || case when 'manage_roles' = any(r.permissions) then array['view_roles'] else array[]::text[] end
      || case when 'manage_locations' = any(r.permissions) then array['view_locations'] else array[]::text[] end
      || case when 'manage_par_levels' = any(r.permissions) then array['view_par_levels'] else array[]::text[] end
      || case when 'manage_void_reasons' = any(r.permissions) then array['view_void_reasons'] else array[]::text[] end
      || case when 'manage_policies' = any(r.permissions) then array['view_policies'] else array[]::text[] end
  ) as p
);
