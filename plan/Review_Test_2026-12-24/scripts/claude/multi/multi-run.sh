#!/usr/bin/env bash
# multi-run.sh: 10-minute soak mix on API A (4020) and API B (4021) with a graceful rolling restart
L=/tmp/claude-1000/s/990450066141/scratchpad/lr; O=/var/www/html/idea/shopnetic/tmp/claude_review_2026_12_23/launch_2026_12_24/multi; T=$O/timeline.txt
mark(){ echo "$(date -u +%T) $*" >> $T; }
term(){ local g; g=$(pgrep -f "loadenv/$1.env" | head -1); [ -n "$g" ] && kill -TERM -- -$g && mark "SIGTERM $1 pgid $g"; for i in $(seq 1 30); do pgrep -f "loadenv/$1.env" >/dev/null || break; sleep 1; done; mark "$1 exited after ${i}s"; }
: > $T; mark start
SP=$(grep -o "password: '[^']*'" /var/www/html/idea/shopnetic-review/packages/db/prisma/seed/demo/identity.ts | head -1 | cut -d"'" -f2)
for x in a b; do f=soak.js; [ $x = b ] && f=soak-b.js
 ( cd $O && LRPW=$(cat $L/pw) SELLERPW=$SP /tmp/claude-1000/s/990450066141/scratchpad/lrtools/k6/k6 run -q --no-color -e DUR=10m -e OFFER=01a2a6ce-3aad-7ed3-94cd-a1cbf0cd42d8 -e PID=01a2a6ce-2762-7f40-882e-93c7d64af780 -e SELLER_EMAIL=seller@shopnetic.test --summary-export=$O/k6-$x.json $f > $O/k6-$x.txt 2>&1; mark "k6 $x exit $?" ) &
done
sleep 180; term api; $L/start.sh api api; mark "api A started"
sleep 120; term api-b; $L/start.sh api api-b; mark "api B started"
sleep 120; term workers; $L/start.sh workers workers; mark "workers A started"
wait; mark done
