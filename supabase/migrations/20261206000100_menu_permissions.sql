-- Menu permissions: an admin can switch each sidebar section, and each page inside it, on or off per role
-- (Admin > Roles > "Menu: ..." groups).
--
--   * section_store, section_outlet, section_lab, section_reports, section_admin turn a whole sidebar section on or off.
--   * page_* turns one entry inside a section on or off (page_dashboard, page_transfers, page_registers, ...).
--   * An entry shows, and its page opens, only when the role has the section, the page, and the permission for what
--     the page does. The menu permissions only ever hide things; they never grant an action.
--   * Every existing role gets all of them here, so nobody loses a menu entry when this runs. Untick them on
--     Admin > Roles to hide things. ADMIN is locked and takes its permissions from the application code; it is
--     updated here only so the stored row matches.
-- Safe to run again: a permission already on a role is not added twice.

update consumables.roles r
set permissions = (
  select coalesce(array_agg(distinct p order by p), '{}')
  from unnest(
    r.permissions || array[
      'section_store', 'section_outlet', 'section_lab', 'section_reports', 'section_admin',
      'page_dashboard', 'page_stock_in', 'page_transfers', 'page_requests', 'page_receive', 'page_stock', 'page_label_check',
      'page_lab_dashboard', 'page_issue', 'page_used_for_test', 'page_return', 'page_void', 'page_conversion',
      'page_worksheets', 'page_registers', 'page_item_types', 'page_test_catalog',
      'page_discrepancies', 'page_outstanding', 'page_expiring_stock', 'page_count_variances', 'page_reconciliation',
      'page_exceptions', 'page_orphan_issues', 'page_bottle_history',
      'page_overview', 'page_users', 'page_roles', 'page_locations', 'page_target_stock', 'page_void_reasons',
      'page_issue_policies', 'page_imports', 'page_login_pictures'
    ]
  ) as p
);
