// 万向节（Cardan joint）· 销 pin —— FDM/PLA，单位 mm，z-up
// 沿 +Y 建模（销轴 = Y），原点在销轴线上：
//   y 2.8..13.5  Ø4.0 杆（在耳孔 Ø4.4 里做滑动轴承；端部 0.6 倒角引导入孔）
//   y 13.5..15.0 Ø5×1.5 头（贴住耳外侧面，插入深度止挡）
// 轴向保持靠装配时的 CA 点胶（Ø4.0 销 / Ø4.3 盲孔 = 0.15/侧间隙，正好让胶渗进去）。
// 四件相同，±Y/±Z 靠旋转放。
$fn = 64;

pinD   = 4.0;
headD  = 5.0;
headT  = 1.5;
tipY   = 2.8;
headY  = 13.5;

translate([0, tipY, 0]) rotate([-90, 0, 0]) cylinder(d = pinD, h = headY - tipY);
translate([0, tipY, 0]) rotate([-90, 0, 0]) cylinder(d1 = pinD - 1.0, d2 = pinD, h = 0.6);
translate([0, headY, 0]) rotate([-90, 0, 0]) cylinder(d = headD, h = headT);
translate([0, headY + headT, 0]) rotate([-90, 0, 0]) cylinder(d1 = headD, d2 = headD - 0.8, h = 0.3);

datum_cyl("销轴", [0, 8, 0], [0, 1, 0], 2.0);
datum("销端", [0, 2.8, 0]);
datum_plane("销头内侧面", [0, 13.5, 0], [0, -1, 0]);
datum("销头外端", [0, 15.0, 0]);
