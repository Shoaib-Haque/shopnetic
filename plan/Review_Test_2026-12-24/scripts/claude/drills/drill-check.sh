#!/usr/bin/env bash
# drill-check.sh <window start "YYYY-MM-DD HH:MM:SS+00">: invariants on the copy after the drills
W=$1
cd /var/www/html/idea/shopnetic-review/packages/db && set -a && . ./.env && set +a; R="${DATABASE_URL%%\?*}"; C="${R%/*}/shopnetic_load_scratch"; unset DATABASE_URL
[ "$(psql "$C" -Atc 'select current_database()')" = shopnetic_load_scratch ] || exit 1
q(){ echo "$1: $(psql "$C" -At -F' ' -c "$2")"; }
q "orders placed in window" "select count(*) from orders.\"order\" where created_at >= '$W'"
q "parcels in window without payment authorization" "select count(*) from orders.sub_order s join orders.\"order\" o on o.id=s.order_id where o.created_at >= '$W' and s.status='pending' and not exists (select 1 from payment.\"authorization\" a where a.sub_order_id=s.id)"
q "authorizations not authorized (status, n)" "select coalesce(string_agg(status||'='||n, ' '),'none') from (select a.status, count(*) n from payment.\"authorization\" a join orders.sub_order s on s.id=a.sub_order_id join orders.\"order\" o on o.id=s.order_id where o.created_at >= '$W' group by 1) x"
q "checkout sessions by status in window" "select string_agg(status||'='||n, ' ') from (select status, count(*) n from orders.checkout_session where created_at >= '$W' group by 1) x"
q "placed sessions without order" "select count(*) from orders.checkout_session where created_at >= '$W' and status='placed' and order_id is null"
q "active holds past expiry" "select count(*) from inventory.stock_reservation where status='active' and expires_at < now() - interval '2 minutes'"
q "reservations by status in window" "select string_agg(status||'='||n, ' ') from (select status, count(*) n from inventory.stock_reservation where created_at >= '$W' group by 1) x"
for s in cart catalog identity inventory orders review seller; do q "unsent $s.outbox" "select count(*) from $s.outbox where published_at is null"; done 2>&1 | sed 's/ERROR.*/(column differs)/'
q "test item stock (on_hand, reserved)" "select on_hand, reserved from inventory.stock where id='01a2a6ce-3ac7-79a1-88cb-6649b8df7740'"
echo "redis keys: $(docker exec lr-load-redis redis-cli dbsize) | job schedulers: $(docker exec lr-load-redis redis-cli --scan --pattern 'bull:*:repeat' | wc -l) | failed jobs: $(for k in $(docker exec lr-load-redis redis-cli --scan --pattern 'bull:*:failed'); do docker exec lr-load-redis redis-cli zcard $k; done | paste -sd+ | bc)"
python3 - <<'PY'
import json,urllib.request,collections
subs=collections.Counter(); start=0
while True:
    d=json.load(urllib.request.urlopen(f"http://127.0.0.1:8036/api/v1/messages?start={start}&limit=1000"))
    m=d.get('messages',[])
    for x in m: subs[(x['Subject'], x['To'][0]['Address'] if x['To'] else '')]+=1
    start+=len(m)
    if not m or start>=d.get('total',0): break
dups=sum(1 for k,v in subs.items() if v>1)
kinds=collections.Counter(s.split('SN-')[0].strip()[:40] for (s,_) in subs)
print("mailpit total", start, "| same subject+recipient more than once:", dups)
print("top subjects:", kinds.most_common(5))
PY
