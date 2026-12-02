// 万向节（Cardan joint）· 左叉 yoke_left —— FDM/PLA，单位 mm，z-up
// 轴沿 X：轴端 x=-47，轮毂 x∈[-32,-20]；两耳在 ±Y；耳端是**闭合** Ø11 环（孔 Ø4.4）。
// 装配：销是独立件，从耳外侧穿进耳孔、压配到十字轴的 ±Y 盲孔里。
$fn = 64;

shaftD    = 8;
shaftEndX = -47;
hubX0     = -32;
hubX1     = -20;
hubY      = 28;
hubZ      = 18;
armY      = 11;
armT      = 5;
armH0     = 13;
armH1     = 11;
armX0     = -22;
armX1     = -1;
ringOD    = 11;
ringID    = 4.4;    // 销 Ø4.0 → 0.2mm 径向间隙（运动副）

module arm(s) {
  difference() {
    union() {
      hull() {
        translate([armX0, s*armY - armT/2, -armH0/2]) cube([1, armT, armH0]);
        translate([armX1, s*armY - armT/2, -armH1/2]) cube([1, armT, armH1]);
      }
      translate([0, s*armY, 0]) rotate([90, 0, 0]) cylinder(d = ringOD, h = armT, center = true);
    }
    // 闭合轴承孔（沿 Y）——必须切穿耳板本体
    translate([0, s*armY - 8, 0]) rotate([-90, 0, 0]) cylinder(d = ringID, h = 16);
  }
}

module hub() {
  hull() for (yy = [-1, 1]) for (zz = [-1, 1])
    translate([hubX0, yy*(hubY/2 - 3), zz*(hubZ/2 - 3)])
      rotate([0, 90, 0]) cylinder(r = 3, h = hubX1 - hubX0);
}

module yoke() {
  translate([shaftEndX, 0, 0]) rotate([0, 90, 0])
    cylinder(d = shaftD, h = -33 - shaftEndX);
  translate([shaftEndX, 0, 0]) rotate([0, 90, 0])
    cylinder(d1 = shaftD - 1.2, d2 = shaftD, h = 0.6);
  translate([-33.5, 0, 0]) rotate([0, 90, 0])
    cylinder(d1 = shaftD, d2 = 18, h = 2);
  hub();
  arm(1);
  arm(-1);
}

yoke();

datum("轴端", [-47, 0, 0]);
datum_axis("主轴", [-32, 0, 0], [1, 0, 0]);
datum_cyl("轴承孔+Y", [0, 11, 0], [0, 1, 0], 2.2);
datum_cyl("轴承孔-Y", [0, -11, 0], [0, -1, 0], 2.2);
datum_plane("耳外侧+Y", [0, 13.5, 0], [0, 1, 0]);
datum_plane("耳外侧-Y", [0, -13.5, 0], [0, -1, 0]);
