#!/usr/bin/env bash
# start.sh <app-dir-name> <envname> : start one copy process with a clean env; prints nothing
L=/tmp/claude-1000/s/990450066141/scratchpad/lr; E=$L/loadenv; RV=/var/www/html/idea/shopnetic-review
cd $RV/apps/$1 || exit 1
if [ "$2" = storefront ]; then
  env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production API_BASE_URL=http://127.0.0.1:4020 PORT=3020 setsid nohup node_modules/.bin/next start -p 3020 > $L/run-$2.log 2>&1 < /dev/null &
else
  env -i PATH="$PATH" HOME="$HOME" setsid nohup node --env-file=$E/$2.env dist/main.js > $L/run-$2.log 2>&1 < /dev/null &
fi
