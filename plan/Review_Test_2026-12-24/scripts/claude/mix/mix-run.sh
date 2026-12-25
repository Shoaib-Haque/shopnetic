#!/usr/bin/env bash
# mix-run.sh: 15-minute combined mix on the copy (backend soak mix + storefront pages + staff screens)
L=/tmp/claude-1000/s/990450066141/scratchpad/lr; O=/var/www/html/idea/shopnetic/tmp/claude_review_2026_12_23/launch_2026_12_24/mix; K=/tmp/claude-1000/s/990450066141/scratchpad/lrtools/k6/k6
cd /var/www/html/idea/shopnetic-review/packages/db && set -a && . ./.env && set +a; U="${DATABASE_URL%%\?*}"; export SOAK_DB="${U%/*}/shopnetic_load_scratch"; unset DATABASE_URL
SP=$(grep -o "password: '[^']*'" /var/www/html/idea/shopnetic-review/packages/db/prisma/seed/demo/identity.ts | head -1 | cut -d"'" -f2)
date -u +%T > $O/start.txt
$L/soak-sampler.sh $O 960 - $(pgrep -f loadenv/api.env | head -1) $(pgrep -f loadenv/workers.env | head -1) $(pgrep -f loadenv/realtime.env | head -1) lr-load-redis 0 &
cd $O
LRPW=$(cat $L/pw) SELLERPW=$SP $K run -q --no-color -e DUR=15m -e OFFER=01a2a6ce-3aad-7ed3-94cd-a1cbf0cd42d8 -e PID=01a2a6ce-2762-7f40-882e-93c7d64af780 -e SELLER_EMAIL=seller@shopnetic.test --summary-export=$O/k6-soak.json soak.js > $O/k6-soak.txt 2>&1 &
$K run -q --no-color -e DUR=15m --summary-export=$O/k6-pages.json pages.js > $O/k6-pages.txt 2>&1 &
SELLERPW=$SP $K run -q --no-color -e DUR=15m -e SELLER_EMAIL=seller@shopnetic.test --summary-export=$O/k6-staff.json staff.js > $O/k6-staff.txt 2>&1 &
wait
date -u +%T > $O/end.txt
