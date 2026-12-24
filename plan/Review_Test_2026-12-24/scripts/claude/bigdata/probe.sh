#!/usr/bin/env bash
# usage: probe.sh <label> ; needs tokens in $S/tok.{admin,seller,buyer,delivery}; times each URL 5x (first is cold)
B=http://127.0.0.1:4020; S=$(dirname "$0"); L=$1
t(){ local who=$1 name=$2 path=$3; local tok; tok=$(cat $S/tok.$who); local arr=(); local code
  for i in 1 2 3 4 5; do r=$(curl -s -o /dev/null -w '%{http_code} %{time_total}' -H "authorization: Bearer $tok" "$B$path"); code=${r%% *}; arr+=("${r##* }"); done
  printf '%-8s %-34s %s cold=%5.0fms warm_med=%5.0fms max=%5.0fms\n' "$who" "$name" "$code" "$(echo "${arr[0]}*1000"|bc)" "$(printf '%s\n' "${arr[@]:1}"|sort -n|sed -n 2p|awk '{print $1*1000}')" "$(printf '%s\n' "${arr[@]}"|sort -n|tail -1|awk '{print $1*1000}')"; }
echo "# $L $(date -u +%FT%TZ)"
t admin  orders_list            "/admin/v1/orders"
t admin  orders_status_delivered "/admin/v1/orders?status=delivered"
t admin  orders_search_number   "/admin/v1/orders?q=SN-261125"
t admin  orders_search_email    "/admin/v1/orders?q=lr-big-123456"
t admin  orders_search_miss     "/admin/v1/orders?q=zzzzzz"
t admin  buyers_list            "/admin/v1/buyers"
t admin  buyers_search          "/admin/v1/buyers?q=lr-big-19999"
t admin  buyer_detail           "/admin/v1/buyers/$(cat $S/id.buyer)"
t admin  order_detail           "/admin/v1/orders/$(cat $S/id.order)"
t admin  returns_list           "/admin/v1/returns"
t admin  ledger                 "/admin/v1/ledger"
t admin  report_sales_365d      "/admin/v1/reports/sales?from=$(date -u -d '-364 days' +%F)&to=$(date -u +%F)"
t admin  report_sellers_365d    "/admin/v1/reports/sellers?from=$(date -u -d '-364 days' +%F)&to=$(date -u +%F)"
t admin  report_operations_30d  "/admin/v1/reports/operations?from=$(date -u -d '-29 days' +%F)&to=$(date -u +%F)"
for tab in to_confirm to_pack delivered cancelled returned; do t seller "seller_orders_$tab" "/seller/v1/orders?tab=$tab"; done
t seller seller_orders_search   "/seller/v1/orders?tab=delivered&q=SN-2611"
t seller seller_report_sales    "/seller/v1/reports/sales?from=$(date -u -d '-364 days' +%F)&to=$(date -u +%F)"
t seller seller_report_products "/seller/v1/reports/products?from=$(date -u -d '-364 days' +%F)&to=$(date -u +%F)"
t seller seller_health          "/seller/v1/health"
t buyer  my_orders              "/orders/v1/me/orders"
t delivery delivery_parcels     "/delivery/v1/parcels"
