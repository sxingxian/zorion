-- Superior Niko may see what the person's own screens show, votes and trips included, for links made with a code that said
-- so. Links from before this keep to when a meetup is and who is coming.
alter table niko_links add column everything boolean not null default false;
