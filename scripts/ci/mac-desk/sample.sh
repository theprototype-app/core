#!/usr/bin/env bash
# scripts/ci/mac-desk/sample.sh <out.tsv> -- every 30 s: time, load (1/5/15), memory_pressure free %, swap used, thermal.
# queue.sh runs it beside a battery, so a report can say what the machine was doing (other lanes' load included).
out="${1:?out}"
[ -s "$out" ] || printf 't\tload1\tload5\tload15\tmem_free_pct\tswap_used\tthermal\n' > "$out"
while :; do
  l=$(sysctl -n vm.loadavg | tr -d '{}' | awk '{print $1"\t"$2"\t"$3}')
  m=$(memory_pressure 2>/dev/null | awk -F': ' '/free percentage/{gsub("%","",$2);print $2}')
  s=$(sysctl -n vm.swapusage | awk '{print $6}')
  th=$(pmset -g therm 2>/dev/null | grep -iE "warning level|CPU_Speed_Limit|No thermal" | tr '\n' ' ' | sed 's/[[:space:]][[:space:]]*/ /g')
  printf '%s\t%s\t%s\t%s\t%s\n' "$(date +%H:%M:%S)" "$l" "$m" "$s" "${th:-?}" >> "$out"
  sleep 30
done
