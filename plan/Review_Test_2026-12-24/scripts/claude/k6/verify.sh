#!/bin/bash
# verify.sh <since ISO time>  -> integrity checks on the load copy
cd /var/www/html/idea/shopnetic-review/packages/db && set -a && . ./.env && set +a; U="${DATABASE_URL%%\?*}"; C="${U%/*}/shopnetic_load_scratch"
S="$1"; OFF=01a2a6ce-3aad-7ed3-94cd-a1cbf0cd42d8
psql "$C" -At -F' | ' <<SQL
select 'orders placed', count(*), count(distinct checkout_session_id), count(distinct account_id) from orders."order" where created_at >= '$S';
select 'orders with !=1 authorization', count(*) from orders.sub_order so join orders."order" o on o.id=so.order_id where o.created_at>='$S' and (select count(*) from payment.authorization a where a.sub_order_id=so.id) <> 1;
select 'authorizations by status', a.status, count(*), sum(a.amount_minor) from payment.authorization a join orders.sub_order so on so.id=a.sub_order_id join orders."order" o on o.id=so.order_id where o.created_at>='$S' group by a.status;
select 'auth amount = sub_order total', bool_and(a.amount_minor = so.total_minor) from payment.authorization a join orders.sub_order so on so.id=a.sub_order_id join orders."order" o on o.id=so.order_id where o.created_at>='$S';
select 'stock on_hand / reserved', on_hand, reserved from inventory.stock where offer_id='$OFF';
select 'order lines for item since', coalesce(sum(ol.qty),0) from orders.order_line ol join orders.sub_order so on so.id=ol.sub_order_id join orders."order" o on o.id=so.order_id where o.created_at>='$S' and ol.offer_id='$OFF';
select 'ledger balance (all journals)', coalesce(sum(debit_minor)-sum(credit_minor),0) from ledger.entry;
select 'unbalanced journals', count(*) from (select journal_id from ledger.entry group by journal_id having sum(debit_minor)<>sum(credit_minor)) x;
select 'invoices since', kind, count(*), count(pdf_key) from orders.document where created_at>='$S' group by kind;
select 'open checkout sessions left', count(*) from orders.checkout_session where status='open' and created_at>='$S';
select 'unsent outbox (orders)', count(*) from orders.outbox where published_at is null;
SQL
echo "mail queue db7: wait=$(docker exec shopnetic-review-redis-1 redis-cli -n 7 llen bull:mail:wait | tr -d '\r') failed=$(docker exec shopnetic-review-redis-1 redis-cli -n 7 zcard bull:mail:failed | tr -d '\r') | copy mailbox: $(curl -s 'http://127.0.0.1:8036/api/v1/messages?limit=1' | python3 -c 'import sys,json;print(json.load(sys.stdin)["total"])')"
