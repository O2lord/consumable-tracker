-- Store permissions: the Roles screen now has one card per Store page, each with its own "see" and "do" permissions.
-- Two new "see" permissions split what used to be implied by an action or by another permission:
--
--   * view_stock_in  read-only look at deliveries, cartons, packs and batches. Until now stock_in was the only
--                    permission on those pages, so everyone who holds stock_in keeps access by getting this too.
--   * view_requests  read-only look at stock requests. Until now the request pages opened for anyone with
--                    create_request, review_requests or view_reports, so those roles get this too.
--
-- Nobody loses access. A role created from now on ticks them on the Roles screen like any other permission.
-- Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(
    r.permissions
      || case when 'stock_in' = any(r.permissions) then array['view_stock_in'] else array[]::text[] end
      || case
           when r.permissions && array['create_request', 'review_requests', 'view_reports'] then array['view_requests']
           else array[]::text[]
         end
  ) as p
);
