#!/bin/bash
# pub.sh <productId> <count> <gap s> <start delay s>
sleep $4; for i in $(seq 1 $2); do docker exec shopnetic-review-redis-1 redis-cli PUBLISH shopnetic:realtime-events "{\"namespace\":\"/catalog\",\"room\":\"product:$1\",\"event\":\"stock.updated\",\"data\":{\"sentAt\":$(date +%s%3N),\"n\":$i,\"available\":$((100-i))}}" > /dev/null; sleep $3; done
