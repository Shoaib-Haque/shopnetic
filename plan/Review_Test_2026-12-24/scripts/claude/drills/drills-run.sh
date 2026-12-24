#!/usr/bin/env bash
# drills-run.sh: 16-minute soak mix on the copy with five failures injected; timeline in drills/timeline.txt
L=/tmp/claude-1000/s/990450066141/scratchpad/lr; O=/var/www/html/idea/shopnetic/tmp/claude_review_2026_12_23/launch_2026_12_24/drills; T=$O/timeline.txt
cd /var/www/html/idea/shopnetic-review/packages/db && set -a && . ./.env && set +a; U="${DATABASE_URL%%\?*}"; export SOAK_DB="${U%/*}/shopnetic_load_scratch"; unset DATABASE_URL
[ "$(psql "$SOAK_DB" -Atc 'select current_database()')" = shopnetic_load_scratch ] || { echo "wrong db"; exit 1; }
read A W R I < $L/load-pgids
mark(){ echo "$(date -u +%T) $*" >> $T; }
kp(){ local g; g=$(pgrep -f "loadenv/$1.env" | head -1); [ -n "$g" ] && kill -9 -- -$g && mark "SIGKILL $1 pgid $g"; }
: > $T; mark "start"
mkdir -p $O/samples; $O/soak-sampler.sh $O/samples 960 - $A $W $R lr-load-redis 0 &
$L/browser-probe.sh $O/browser.txt 960 &
( cd $O && LRPW=$(cat $L/pw) SELLERPW=$(grep -o "password: '[^']*'" /var/www/html/idea/shopnetic-review/packages/db/prisma/seed/demo/identity.ts | head -1 | cut -d"'" -f2) \
  /tmp/claude-1000/s/990450066141/scratchpad/lrtools/k6/k6 run -q --no-color -e DUR=16m -e OFFER=01a2a6ce-3aad-7ed3-94cd-a1cbf0cd42d8 -e PID=01a2a6ce-2762-7f40-882e-93c7d64af780 -e SELLER_EMAIL=seller@shopnetic.test \
  --summary-export=$O/k6.json soak.js > $O/k6.txt 2>&1; echo "$(date -u +%T) k6 exit $?" >> $T ) &
sleep 120; mark "D1 API down 30 s"; kp api; sleep 30; $L/start.sh api api; mark "D1 API restarted"
sleep 150; mark "D2 workers down 60 s"; kp workers; sleep 60; $L/start.sh workers workers; mark "D2 workers restarted"
sleep 120; mark "D3 Redis restart (data lost, no persistence)"; docker restart lr-load-redis >/dev/null; mark "D3 Redis back"
sleep 120; mark "D4 search paused 60 s"; docker pause lr-load-meili >/dev/null; sleep 60; docker unpause lr-load-meili >/dev/null; mark "D4 search back"
sleep 120; mark "D5 all copy DB connections terminated"; psql "$SOAK_DB" -Atc "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname='shopnetic_load_scratch' and pid<>pg_backend_pid()" >> $T
wait; for n in api workers realtime indexer; do pgrep -f "loadenv/$n.env" | head -1; done | paste -sd' ' > $L/load-pgids; mark "done"
