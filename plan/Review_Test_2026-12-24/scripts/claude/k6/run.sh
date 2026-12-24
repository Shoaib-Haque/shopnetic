#!/bin/bash
# run.sh <name> <vus> -> runs purchase rush and verify
D=/tmp/claude-1000/s/990450066141/scratchpad/lr; O=/var/www/html/idea/shopnetic/tmp/claude_review_2026_12_23/launch_2026_12_24/k6
python3 $D/k6/refresh.py >/dev/null; S=$(date -u +"%Y-%m-%d %H:%M:%S+00")
(while true; do echo "$(date -u +%T) pg=$(docker exec shopnetic-review-postgres-1 psql -U shopnetic -Atc 'select count(*) from pg_stat_activity' 2>/dev/null || echo ?)"; sleep 2; done) > $O/$1-pg.txt 2>&1 & MON=$!
cd $D/k6 && ../../lrtools/k6/k6 run -q --no-color -e OFFER=01a2a6ce-3aad-7ed3-94cd-a1cbf0cd42d8 -e VUS=$2 --summary-export=$O/$1.json purchase.js > $O/$1.txt 2>&1; echo "k6 exit $?"
kill $MON; sleep 25
python3 - $O/$1.json <<'P'
import json,sys
j=json.load(open(sys.argv[1]))['metrics']
g=lambda k,f: j.get(k,{}).get(f)
print('placed',g('purchase_placed','count'),'failed',g('purchase_failed','count'),'| http_reqs',g('http_reqs','count'),'failed rate',round(g('http_req_failed','value') or 0,3))
for s in ['cart_add','session','address','hold','review','place']:
    m=j.get('step_'+s,{}); print(f"  {s:9} med={m.get('med',0):.0f} p95={m.get('p(95)',0):.0f} p99={m.get('p(99)',0):.0f} max={m.get('max',0):.0f} ms")
P
grep -o 'GoError: [a-z_]* [0-9]* {[^,]*,[^,]*,[^,]*,[^,]*,\\"code\\":\\"[A-Z_]*' $O/$1.txt | sed 's/{.*code\\":\\"/ /' | sort | uniq -c | sort -rn | head -5
echo "max pg connections seen: $(awk -F'pg=' '{print $2}' $O/$1-pg.txt | sort -n | tail -1)"
$D/k6/verify.sh "$S" | tee $O/$1-verify.txt
