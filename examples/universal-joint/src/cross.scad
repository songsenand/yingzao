// 万向节（Cardan joint）· 十字轴 cross —— FDM/PLA，单位 mm，z-up
// 12×14×14 圆角块 + 四个 Ø4.3×4.5 盲孔（±Y/±Z，互不相交，中间留 4mm 实体），孔口 0.6 倒角。
// Ø4.3 是给销的压配量（销 Ø4.0，0.15mm 径向）。
$fn = 64;

blockX = 12; blockY = 14; blockZ = 14;
boreD  = 4.3;
boreDepth = 4.5;
csk    = 0.6;

module blk() {
  hull() for (yy = [-1, 1]) for (zz = [-1, 1])
    translate([-blockX/2, yy*(blockY/2 - 2), zz*(blockZ/2 - 2)])
      rotate([0, 90, 0]) cylinder(r = 2, h = blockX);
}

module bores() {
  for (s = [-1, 1]) {
    translate([0, s*(blockY/2 - boreDepth), 0]) rotate([-90*s, 0, 0]) cylinder(d = boreD, h = boreDepth);
    translate([0, s*(blockY/2 - csk), 0]) rotate([-90*s, 0, 0]) cylinder(d1 = boreD, d2 = boreD + 1.2, h = csk);
    translate([0, 0, s*(blockZ/2 - boreDepth)]) rotate([s < 0 ? 180 : 0, 0, 0]) cylinder(d = boreD, h = boreDepth);
    translate([0, 0, s*(blockZ/2 - csk)]) rotate([s < 0 ? 180 : 0, 0, 0]) cylinder(d1 = boreD, d2 = boreD + 1.2, h = csk);
  }
}

difference() { blk(); bores(); }

datum("中心", [0, 0, 0]);
datum_cyl("孔+Y", [0, 5, 0], [0, 1, 0], 2.15);
datum_cyl("孔-Y", [0, -5, 0], [0, 1, 0], 2.15);
datum_cyl("孔+Z", [0, 0, 5], [0, 0, 1], 2.15);
datum_cyl("孔-Z", [0, 0, -5], [0, 0, 1], 2.15);
