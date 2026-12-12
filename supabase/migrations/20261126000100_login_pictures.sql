-- Login pictures: the photos shown in the green hero panel of the sign-in page.
--
--   * The image files live in a Supabase Storage bucket, "login-pictures". The bucket is public-read, so
--     the sign-in page (where nobody is signed in yet) can show them. Only the server writes to it, using
--     the service role key, so there are no storage policies for uploading.
--   * consumables.login_pictures lists the pictures, with an on/off switch for each. The sign-in page
--     picks one of the active pictures at random on every visit. With none active it shows the green gradient.
--   * A new permission, manage_login_pictures, opens Admin > Login pictures. Only ADMIN holds it by default;
--     tick it for other roles on Admin > Roles. ADMIN is locked, so its permissions come from the
--     application code; it is updated here only so the stored row matches.
-- The statement parts are safe to run again.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'login-pictures',
  'login-pictures',
  true,
  5242880, -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create table if not exists consumables.login_pictures (
  id uuid primary key default gen_random_uuid(),
  -- The object's name inside the bucket, for example "6f1c...e2.jpg".
  storage_path text not null unique,
  -- The name the file had when it was uploaded, to recognise it on the admin screen.
  file_name text not null check (length(btrim(file_name)) between 1 and 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists login_pictures_active_idx on consumables.login_pictures (active);

drop trigger if exists login_pictures_updated_at on consumables.login_pictures;
create trigger login_pictures_updated_at before update on consumables.login_pictures
  for each row execute function consumables.set_updated_at();

-- No policies: the app reads and writes this table through its own database connection, never through
-- the public API.
alter table consumables.login_pictures enable row level security;

update consumables.roles
set permissions = array_append(permissions, 'manage_login_pictures')
where code = 'ADMIN'
  and not ('manage_login_pictures' = any (permissions));
