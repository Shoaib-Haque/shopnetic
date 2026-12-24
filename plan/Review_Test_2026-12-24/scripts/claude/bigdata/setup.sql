\set ON_ERROR_STOP 1
select current_database() = 'shopnetic_load_scratch' as ok \gset
\if :ok
\else
  \echo WRONG DB; \quit
\endif
create or replace function lr_map(u uuid, k int) returns uuid language sql immutable as $$ select case when u is null then null else md5(u::text||':'||k)::uuid end $$;
create or replace function lr_h(t text) returns bigint language sql immutable as $$ select ('x'||substr(md5(t),1,12))::bit(48)::bigint $$;
-- 200k buyers cloned from lr-soak3-001 (no credentials: cannot sign in)
insert into identity.account (id,email,plane,status,email_verified_at,created_at,updated_at,buyer_status)
select md5('lrbig'||g)::uuid, 'lr-big-'||lpad(g::text,6,'0')||'@shopnetic.test', a.plane, a.status, now(), now() - (g % 700)*interval '1 day', now(), a.buyer_status
from identity.account a, generate_series(1,200000) g where a.email='lr-soak3-001@shopnetic.test';
insert into identity."grant" (id,account_id,role_id,scope_type,scope_id,created_at,updated_at)
select md5('lrbigg'||ac.id)::uuid, ac.id, g.role_id, g.scope_type, g.scope_id, ac.created_at, now()
from identity.account ac, identity."grant" g join identity.account s on s.id=g.account_id and s.email='lr-soak3-001@shopnetic.test'
where ac.email like 'lr-big-%';
create table lr_buyers as select row_number() over (order by id) rn, id from identity.account where email like 'lr-big-%' or email like 'lr-soak3-%';
create unique index on lr_buyers(rn);
-- templates: finished trees for history (weighted), pending trees for the last 2 days
create table lr_tpl as
select o.id, o.placed_at, case when bool_and(s.status='delivered') then 8 when bool_or(s.status='returned') then 3 else 1 end w, false open
from orders."order" o join orders.sub_order s on s.order_id=o.id
group by o.id, o.placed_at having bool_and(s.status in ('delivered','cancelled','returned'))
union all
select o.id, o.placed_at, 1, true from orders."order" o join orders.sub_order s on s.order_id=o.id
group by o.id, o.placed_at having bool_and(s.status='pending');
select open, count(*), sum(w) from lr_tpl group by 1;
