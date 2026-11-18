-- Pro hosts can let guests pick how they travel. The meetup's travel_mode becomes the default,
-- and a person's own pick (null: the default) is used for their trip times and route line.
alter table meetups add column guest_travel boolean not null default false;
alter table participants add column travel_mode text check (travel_mode in ('walk', 'transit', 'cycle', 'drive'));
