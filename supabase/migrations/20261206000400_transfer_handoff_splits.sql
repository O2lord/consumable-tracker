-- Two more splits on the Roles screen. Nobody loses access: each new permission goes to every role that already held the
-- one it was split from.
--
--   * cancel_transfer   cancel a draft transfer. Was part of dispatch.
--   * manage_handoffs   send bottles on to another location, confirm receipt and answer return requests (the hand-offs).
--                       Was part of return.
--
-- Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(
    r.permissions
      || case when 'dispatch' = any(r.permissions) then array['cancel_transfer'] else array[]::text[] end
      || case when 'return' = any(r.permissions) then array['manage_handoffs'] else array[]::text[] end
  ) as p
);
