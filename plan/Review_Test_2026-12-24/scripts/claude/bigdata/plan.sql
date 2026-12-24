\set ON_ERROR_STOP 1
select current_database() = 'shopnetic_load_scratch' as ok \gset
\if :ok
\else
  \echo WRONG DB; \quit
\endif
create table lr_plan as
with r as (
  select t.id old, k, t.open, coalesce(t.placed_at, now()) pa, lr_h(t.id::text||k) h
  from lr_tpl t, lateral generate_series(1, case when t.open then 3 else 4386*t.w end) k)
select old, k,
  pa - case when open then now() - (h % 172800) * interval '1 second'
            else now() - interval '2 days' - (h % 363) * interval '1 day' - ((h / 363) % 86400) * interval '1 second' end delta,
  (select id from lr_buyers where rn = 1 + (r.h / 7) % (select count(*) from lr_buyers)) acct,
  (row_number() over ()) % 40 b
from r;
create index on lr_plan(old); create index on lr_plan(b);
select count(*), min(b), max(b) from lr_plan;
