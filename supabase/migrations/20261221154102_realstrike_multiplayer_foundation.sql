-- REALSTRIKE AR multiplayer foundation
-- Lobby and final result records only. High-frequency movement/combat uses authenticated Realtime.
create extension if not exists pgcrypto;

create table public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique check (room_code ~ '^[A-Z0-9]{6}$'),
  mode text not null check (mode in ('survival','battle_royale')),
  status text not null default 'waiting' check (status in ('waiting','starting','active','finished','cancelled')),
  host_user_id uuid not null references auth.users(id) on delete cascade,
  max_players smallint not null default 8 check (max_players between 2 and 8),
  region text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create table public.room_players (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  ready boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (room_id,user_id)
);
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid unique references public.game_rooms(id) on delete set null,
  mode text not null check (mode in ('survival','battle_royale')),
  status text not null default 'active' check (status in ('active','finished','abandoned')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  winner_user_id uuid references auth.users(id) on delete set null
);
create table public.match_players (
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  placement smallint check (placement between 1 and 8),
  kills integer not null default 0 check (kills >= 0),
  score integer not null default 0 check (score >= 0),
  survival_wave integer not null default 0 check (survival_wave >= 0),
  joined_at timestamptz not null default now(),
  primary key (match_id,user_id)
);
create index game_rooms_waiting_idx on public.game_rooms(mode,created_at) where status='waiting';
create index room_players_user_idx on public.room_players(user_id,joined_at desc);
create index match_players_user_idx on public.match_players(user_id,joined_at desc);
alter table public.game_rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
grant select,insert,update,delete on public.game_rooms to authenticated;
grant select,insert,update,delete on public.room_players to authenticated;
grant select on public.matches to authenticated;
grant select on public.match_players to authenticated;
create policy "authenticated users can view waiting rooms or their own rooms"
on public.game_rooms for select to authenticated
using (status='waiting' or host_user_id=(select auth.uid()) or exists (
  select 1 from public.room_players rp where rp.room_id=game_rooms.id and rp.user_id=(select auth.uid())
));
create policy "users can create rooms as themselves"
on public.game_rooms for insert to authenticated with check (host_user_id=(select auth.uid()));
create policy "hosts can update their rooms"
on public.game_rooms for update to authenticated
using (host_user_id=(select auth.uid())) with check (host_user_id=(select auth.uid()));
create policy "hosts can delete waiting rooms"
on public.game_rooms for delete to authenticated
using (host_user_id=(select auth.uid()) and status='waiting');
create policy "players can view their own room membership and hosts can view roster"
on public.room_players for select to authenticated
using (user_id=(select auth.uid()) or exists (
  select 1 from public.game_rooms gr where gr.id=room_players.room_id and gr.host_user_id=(select auth.uid())
));
create policy "users can join as themselves"
on public.room_players for insert to authenticated
with check (user_id=(select auth.uid()) and exists (
  select 1 from public.game_rooms gr where gr.id=room_players.room_id and gr.status='waiting'
));
create policy "players can update their own ready state"
on public.room_players for update to authenticated
using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy "players can leave their own room"
on public.room_players for delete to authenticated using (user_id=(select auth.uid()));
create policy "participants can view matches"
on public.matches for select to authenticated
using (exists (select 1 from public.match_players mp where mp.match_id=matches.id and mp.user_id=(select auth.uid())));
create policy "players can view their own match statistics"
on public.match_players for select to authenticated using (user_id=(select auth.uid()));
comment on table public.game_rooms is 'Lobby metadata only. Live positions and high-frequency combat state use authenticated Realtime channels, not client-trusted database writes.';
comment on table public.match_players is 'Final match statistics; clients must not author damage, eliminations, or winner decisions.';
