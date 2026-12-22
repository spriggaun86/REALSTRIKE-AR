alter table public.game_rooms drop constraint game_rooms_max_players_check;
alter table public.game_rooms add constraint game_rooms_max_players_check check (max_players between 1 and 8 and (max_players >= 2 or mode = 'survival'));
