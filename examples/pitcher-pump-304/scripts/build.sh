#!/usr/bin/env bash
# 导出全部零件 STL（与 cad_part import 的字节来源一致）
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p out/stl
PARTS="base body foot_poppet piston valve_plate rod stop_sleeve clevis head gland bracket lever pivot_pin spout"
for p in $PARTS; do
  openscad -o "out/stl/$p.stl" -D "PART=\"$p\"" source/pump.scad >/dev/null
done
openscad -o out/stl/flow_body.stl -D 'PART="flow_body"' source/pump.scad >/dev/null
echo "built $(ls out/stl/*.stl | wc -l) STL into out/stl/"
