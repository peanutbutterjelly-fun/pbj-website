-- "PBJ Exclusive Host" is now called "PBJ Select Host": rename it on the profiles that already chose it.
update public.profiles set host_kind = 'PBJ Select Host' where host_kind = 'PBJ Exclusive Host';
