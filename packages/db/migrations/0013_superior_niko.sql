-- Superior Niko (app.midnightpoetry.studio) may look at a person's meetups for them, once they link it: they make a
-- short code here (works once, ten minutes) and type it there; it is swapped for a token that can only ask the few
-- questions in apps/app/worker/niko.ts. Look only. The code (HMAC) and the token (SHA-256) are kept only as hashes.
create table niko_links (
  user_id uuid primary key references users (id) on delete cascade,
  code_hash text unique,
  code_expires_at timestamptz,
  token_hash text unique,
  linked_at timestamptz,
  hour timestamptz,                      -- how often it asked in this hour
  asked int not null default 0
);
