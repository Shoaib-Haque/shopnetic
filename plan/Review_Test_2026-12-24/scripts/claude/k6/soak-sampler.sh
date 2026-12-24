#!/bin/bash
# soak-sampler.sh <outdir> <seconds> <dburl or "-" to read SOAK_DB from env> <api_pid> <workers_pid> <realtime_pid> [redis container] [redis db]
# One line a minute: process RSS, Postgres connections, Redis memory/keys, BullMQ wait/failed/delayed,
# unsent outbox rows, open checkout sessions, active stock holds, order count.
O=$1; END=$(( $(date +%s) + $2 )); C=${SOAK_DB:-$3}; A=$4; W=$5; R=$6; RC=${7:-shopnetic-review-redis-1}; N=${8:-7}
rc(){ docker exec $RC redis-cli -n $N "$@" | tr -d '\r'; }
rss(){ ps -o rss= -p $1 2>/dev/null | awk '{printf "%d", $1/1024}'; }
echo "time api_mb workers_mb realtime_mb pg_total pg_db redis_mb redis_keys bull_wait bull_failed bull_delayed outbox_unsent open_sessions active_holds orders" > $O/samples.txt
while [ $(date +%s) -lt $END ]; do
  rm=$(rc info memory | grep '^used_memory:' | cut -d: -f2); rk=$(rc dbsize)
  bw=0; bf=0; bd=0; for q in $(rc --scan --pattern 'bull:*:meta' | sed 's/^bull://; s/:meta$//'); do
    bw=$((bw + $(rc llen bull:$q:wait))); bf=$((bf + $(rc zcard bull:$q:failed))); bd=$((bd + $(rc zcard bull:$q:delayed))); done
  q=$(psql "$C" -At -F' ' -c "select (select count(*) from pg_stat_activity), (select count(*) from pg_stat_activity where datname=current_database()), (select (select count(*) from cart.outbox where published_at is null)+(select count(*) from catalog.outbox where published_at is null)+(select count(*) from identity.outbox where published_at is null)+(select count(*) from inventory.outbox where published_at is null)+(select count(*) from orders.outbox where published_at is null)+(select count(*) from review.outbox where published_at is null)+(select count(*) from seller.outbox where published_at is null)), (select count(*) from orders.checkout_session where status='open'), (select count(*) from inventory.stock_reservation where status::text not in ('released','committed')), (select count(*) from orders.\"order\")")
  echo "$(date -u +%T) $(rss $A) $(rss $W) $(rss $R) $(echo $q | cut -d' ' -f1-2) $((rm/1048576)) $rk $bw $bf $bd $(echo $q | cut -d' ' -f3-)" >> $O/samples.txt
  sleep 60
done
