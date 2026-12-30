-- The redesigned app stands on Zorion's own 3D Singapore, so that's the map for meetups there from now on.
-- 0008 set OneMap for everyone, so this only moves that starting value. An admin can still pick another under Maps.
update settings set value = '"zorion"' where key = 'map_tiles_sg' and value = '"onemap"';
