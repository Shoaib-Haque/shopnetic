#!/usr/bin/env bash
# browser-probe.sh <outfile> <seconds>: every 15 s, headless Chrome renders 4 storefront-copy pages and records time + what the page says
OUT=$1; END=$(( $(date +%s) + $2 )); P=/tmp/claude-1000/s/990450066141/scratchpad/lr/chrome-profile; mkdir -p $P
pages=("/en" "/en/search?q=pan" "/en/p/lr-test-sale-pan" "/en/cart")
echo "time page ms bytes verdict visible_chars" > $OUT
while [ $(date +%s) -lt $END ]; do
  for pg in "${pages[@]}"; do
    s=$(date +%s%3N); html=$(timeout 25 google-chrome --headless=new --disable-gpu --no-sandbox --user-data-dir=$P --virtual-time-budget=6000 --dump-dom "http://127.0.0.1:3020$pg" 2>/dev/null); rc=$?; e=$(( $(date +%s%3N) - s ))
    v=$(echo "$html" | python3 -I /tmp/claude-1000/s/990450066141/scratchpad/lr/vis.py); [ $rc -ne 0 ] && v="chrome_rc_$rc $v"
    echo "$(date -u +%T) $pg $e ${#html} $v" >> $OUT
  done; sleep 15
done
