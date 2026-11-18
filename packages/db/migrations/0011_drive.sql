-- Driving as a way to get there ("Car"), alongside walking, transit and cycling.
alter table meetups drop constraint if exists meetups_travel_mode_check;
alter table meetups add constraint meetups_travel_mode_check check (travel_mode in ('walk', 'transit', 'cycle', 'drive'));
