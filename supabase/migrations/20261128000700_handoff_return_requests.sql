-- Asking for a bottle back after it was sent on by mistake (docs/handoffs.md).
--
-- A hand-off the other location has already confirmed cannot be taken back: the bottle is theirs now. The sender
-- raises a return request instead. The location holding the bottle sees it in its Hand-offs and answers it:
--   ACCEPTED   it sends the bottle back (a new SENT hand-off to the asker, made in the same step: return_handoff_id),
--              and the asker confirms it when it arrives, like any other hand-off.
--   DECLINED   the holder keeps it.
--   WITHDRAWN  the asker changed their mind before it was answered.
-- Nothing is ever deleted, so the bottle history shows who asked and who answered.
--
-- Nothing changes for existing data. Safe to run again.

create table if not exists consumables.handoff_return_requests (
  id uuid primary key default gen_random_uuid(),
  -- The CONFIRMED hand-off being asked back.
  handoff_id uuid not null references consumables.specimen_handoffs (id),
  unit_id uuid not null references consumables.units (id),
  -- The location asking (the one that sent the bottle) and the one holding it now.
  requester_location_id uuid not null references consumables.locations (id),
  holder_location_id uuid not null references consumables.locations (id),
  status text not null default 'REQUESTED' check (status in ('REQUESTED', 'ACCEPTED', 'DECLINED', 'WITHDRAWN')),
  note text,
  requested_by uuid not null references consumables.users (id),
  requested_at timestamptz not null default now(),
  resolved_by uuid references consumables.users (id),
  resolved_at timestamptz,
  -- The hand-off back to the asker that the holder's acceptance made.
  return_handoff_id uuid references consumables.specimen_handoffs (id),
  constraint handoff_return_requests_different_places check (requester_location_id <> holder_location_id),
  constraint handoff_return_requests_resolved_together check (
    (status = 'REQUESTED' and resolved_by is null and resolved_at is null)
    or (status <> 'REQUESTED' and resolved_by is not null and resolved_at is not null)
  ),
  constraint handoff_return_requests_accepted_together check (
    (status = 'ACCEPTED') = (return_handoff_id is not null)
  )
);

-- One open request per hand-off: asking twice at the same moment cannot make two.
create unique index if not exists handoff_return_requests_open_key
  on consumables.handoff_return_requests (handoff_id)
  where status = 'REQUESTED';

create index if not exists handoff_return_requests_holder_idx
  on consumables.handoff_return_requests (holder_location_id, status);
create index if not exists handoff_return_requests_requester_idx
  on consumables.handoff_return_requests (requester_location_id, status);
create index if not exists handoff_return_requests_unit_idx
  on consumables.handoff_return_requests (unit_id, requested_at);

-- Same as every other table: RLS on, no policies (server-only access through the service role).
alter table consumables.handoff_return_requests enable row level security;
