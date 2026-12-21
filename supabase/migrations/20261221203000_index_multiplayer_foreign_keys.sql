create index if not exists game_rooms_host_user_idx on public.game_rooms(host_user_id);
create index if not exists matches_winner_user_idx on public.matches(winner_user_id);
