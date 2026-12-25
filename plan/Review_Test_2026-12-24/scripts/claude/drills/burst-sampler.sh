#!/usr/bin/env bash
O=/var/www/html/idea/shopnetic/tmp/claude_review_2026_12_23/launch_2026_12_24/mailburst2
cd /var/www/html/idea/shopnetic-review/packages/db && set -a && . ./.env && set +a; U="${DATABASE_URL%%\?*}"; C="${U%/*}/shopnetic_load_scratch"
echo "time bells reminders_todo outbox_pending workers_rss_mb redis_mb mailpit" > $O/samples.txt
for i in $(seq 1 180); do
  r=$(psql "$C" -At -F' ' -c "select (select count(*) from identity.notification where type='buyer.campaign_started' and payload->>'campaignSlug'='lr-test-flash'), (select count(*) from promotion.campaign_reminder where notified_at is null), (select count(*) from seller.outbox where published_at is null)")
  p=$(pgrep -f "loadenv/workers.env" | head -1); rss=$([ -n "$p" ] && ps -o rss= -p $p | awk '{printf "%d",$1/1024}' || echo 0)
  rm=$(docker exec lr-load-redis redis-cli info memory | awk -F: '/^used_memory:/{printf "%d",$2/1048576}')
  mp=$(curl -s http://127.0.0.1:8036/api/v1/messages?limit=1 | python3 -c 'import sys,json;print(json.load(sys.stdin).get("total",0))' 2>/dev/null)
  echo "$(date -u +%T) $r $rss $rm $mp" >> $O/samples.txt
  set -- $r; [ "$1" -ge 200000 ] && break
  sleep 10
done
echo "$(date -u +%T) sampler end" >> $O/samples.txt
