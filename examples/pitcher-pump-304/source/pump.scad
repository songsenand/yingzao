// 304 不锈钢手压井（pitcher pump）· 单位 mm · z 向上 · 原点在泵轴、底座下表面
// 设计点：活塞中位（z=78），摇臂水平（z=345）。PART 选择出件，默认整机。
// 坐标：+Y 为出水嘴方向，摇臂手柄朝 -Y；摇臂绕 X 轴摆动。
$fn = 72;

// ---------------- 主参数 ----------------
stroke       = 36;      // 活塞行程
piston_bdc   = 60;      // 下止点（活塞底面）
piston_mid   = 108;     // 设计点（上移 30，连杆总长 248≤250）
piston_th    = 12;
piston_od    = 44.6;
bore_d       = 45;
body_od      = 70;
body_bot     = 12;
body_seat    = 22;
body_top     = 250;
top_fl_z     = 262;
bot_fl_d     = 90;
top_fl_d     = 90;
base_d       = 120;
base_t       = 12;
inlet_d      = 26;

pivot_y      = 40;
pivot_z      = 345;
r_rod        = 40;      // 摇臂上连杆销到支点的距离
r_hand       = 160;     // 手柄端到支点（加长：力臂比 4.0；拆散后单件≤400）
lever_z      = 345;
lever_w      = 20;
lever_t      = 10;

head_top     = 304;
bracket_z0   = 274;
bracket_z1   = 360;
bearing_d    = 26;      // 6000 外径
bearing_w    = 8;
pin_d        = 10;

// ---------------- 通用 ----------------
module ring(r, h) { difference() { cylinder(r = r, h = h); translate([0,0,-1]) cylinder(r = r - 2, h = h + 2); } }
module chamfer_ring(r, h, c) { // 孔口倒角
  translate([0,0,h - c]) cylinder(r1 = r, r2 = r + c, h = c);
}

// ---------------- 底座 base ----------------
module base() {
  difference() {
    union() {
      cylinder(d = base_d, h = base_t);
    }
    // 进水孔
    translate([0,0,-1]) cylinder(d = inlet_d, h = base_t + 2);
    translate([0,0,-0.1]) cylinder(d1 = inlet_d + 3, d2 = inlet_d, h = 2); // 下口倒角
    // 出水缺口（让水嘴落水避开底座）
    translate([-30, 44, -1]) cube([60, 31, base_t + 2]);
    // 4× 安装孔 Ø7 @ r54, 45°
    for (a = [45, 135, 225, 315]) rotate([0,0,a]) translate([54,0,-1]) cylinder(d = 7, h = base_t + 2);
    // 4× M5 底孔（车/攻）@ r38, 45°
    for (a = [45, 135, 225, 315]) rotate([0,0,a]) translate([38,0,-1]) cylinder(d = 5.2, h = base_t + 2);
  }

}

// ---------------- 泵体 body ----------------
module body(grooves = true) {
  difference() {
    union() {
      // 下法兰
      translate([0,0,body_bot]) cylinder(d = bot_fl_d, h = 10);
      // 筒身
      translate([0,0,body_bot + 10]) cylinder(d = body_od, h = body_top - body_bot - 10);
      // 上法兰
      translate([0,0,body_top]) cylinder(d = top_fl_d, h = top_fl_z - body_top);
    }
    // 主内孔 Ø45，从阀座面到上端
    translate([0,0,body_seat]) cylinder(d = bore_d, h = top_fl_z - body_seat + 1);
    // 进水孔 Ø26
    translate([0,0,body_bot - 1]) cylinder(d = inlet_d, h = body_seat - body_bot + 1.5);
    // 阀座面下口 0.5 倒角
    translate([0,0,body_seat - 0.5]) cylinder(d1 = inlet_d, d2 = inlet_d + 1, h = 0.5);
    // 下法兰底面 O 圈槽 50×3：ID50.5 / OD56.5，深 2.2
    if (grooves) translate([0,0,body_bot]) difference() {
      cylinder(d = 56.8, h = 2.3);
      translate([0,0,-0.5]) cylinder(d = 50.2, h = 3);
    }
    // 下法兰 4× Ø5.5 @ r38, 45°
    for (a = [45, 135, 225, 315]) rotate([0,0,a]) translate([38,0,body_bot - 1]) cylinder(d = 5.5, h = 12);
    // 上法兰 2× M6 底孔 @ x=±38，深 12
    for (s = [-1, 1]) translate([s*38, 0, body_top - 1]) cylinder(d = 6.2, h = 13);
    // 上法兰顶面 O 圈槽对面的平面已由 head 的槽承担
    // 出水嘴铣平（y=30，弦宽 36）
    translate([-18, 30, 199]) cube([36, 12, 46]);
    // 出水口 Ø16 @ z222
    translate([0, 22, 222]) rotate([-90,0,0]) cylinder(d = 16, h = 8.5);
    // 出水法兰 4× M4 底孔（从平面向里，沿 -Y）
    for (xx = [-13, 13]) for (zz = [207, 237])
      translate([xx, 29.9, zz]) rotate([90,0,0]) cylinder(d = 4.2, h = 12);
    // 内孔口倒角
    translate([0,0,top_fl_z - 0.6]) cylinder(d1 = bore_d, d2 = bore_d + 1.2, h = 0.7);
  }
}

// ---------------- 阀座/底阀 poppet ----------------
module foot_poppet() {
  difference() {
    union() {
      translate([0,0,22]) cylinder(d = 40, h = 6);          // 阀盘
      translate([0,0,28]) cylinder(d = 44.6, h = 18);        // 导向裙
    }
    // 裙部 4 个流水窗
    for (a = [0, 90, 180, 270]) rotate([0,0,a]) translate([0, -5, 30]) cube([60, 10, 14]);
    // 底面 O 圈槽 30×3：ID30.5 / OD36.5，深 2.1
    translate([0,0,22]) difference() {
      cylinder(d = 36.8, h = 2.2);
      translate([0,0,-0.5]) cylinder(d = 30.2, h = 3);
    }

  }
}

// ---------------- 活塞 piston ----------------
module piston() {
  difference() {
    translate([0,0,piston_mid]) cylinder(d = piston_od, h = piston_th);
    // 中心杆孔
    translate([0,0,piston_mid - 1]) cylinder(d = 10.5, h = piston_th + 2);
    // 6× Ø6 过流孔 @ r11
    for (a = [0,60,120,180,240,300]) rotate([0,0,a]) translate([11,0,piston_mid - 1]) cylinder(d = 6, h = piston_th + 2);
    // 外圆 O 圈槽 40×3：槽底 Ø40，宽 4
    translate([0,0,piston_mid + 4]) difference() {
      cylinder(d = piston_od + 0.2, h = 4);
      translate([0,0,-0.1]) cylinder(d = 40, h = 4.2);
    }
    // 上下面倒角
    translate([0,0,piston_mid]) cylinder(d1 = piston_od + 0.6, d2 = piston_od, h = 0.6);
  }
}

// ---------------- 活塞阀片 valve plate ----------------
module valve_plate() {
  difference() {
    translate([0,0,piston_mid + piston_th]) cylinder(d = 40, h = 4);
    translate([0,0,piston_mid + piston_th - 1]) cylinder(d = 10.2, h = 6);
    // 底面 O 圈槽 30×3
    translate([0,0,piston_mid + piston_th]) difference() {
      cylinder(d = 36.8, h = 2.2);
      translate([0,0,-0.5]) cylinder(d = 30.2, h = 3);
    }

  }
}

// ---------------- 连杆 rod（含下法兰、上挡环、上榫头）----------------
module rod() {
  difference() {
    union() {
      translate([0,0,103]) cylinder(d = 30, h = 5);                // 活塞下法兰
      translate([0,0,108]) cylinder(d = 10, h = 321 - 108);        // 杆身
      translate([0,0,321]) cylinder(d = 8, h = 12);               // 上榫头
    }

  }
}

// ---------------- 阀片挡套 stop sleeve ----------------
module stop_sleeve() {
  difference() {
    translate([0,0,132]) cylinder(d = 16, h = 8);
    translate([0,0,131]) cylinder(d = 10.05, h = 10);
  }
}

// ---------------- 连杆头 clevis ----------------
module clevis() {
  difference() {
    union() {
      translate([-14, -4, 327]) cube([28, 8, 8]);                  // 底部方块 z327..335（0.5×45° 去毛刺）
      for (s = [-1, 1])
        translate([s * 10.6 - (s > 0 ? 0 : 3), -8, 335]) cube([3, 16, 25]); // 两侧叉板 335..360
    }
    // 榫头孔 Ø8.05 深 6
    translate([0,0,326.9]) cylinder(d = 8.05, h = 6.2);
    // 叉板横槽 10×6.2 @ z345（销在槽内滑动 ±5mm）
    for (s = [-1, 1]) translate([s * 13.6 - (s > 0 ? 4 : 0), -5, 341.9]) cube([4, 10, 6.2]);

  }
}

// ---------------- 头部 head ----------------
module head(grooves = true) {
  difference() {
    union() {
      translate([0,0,262]) cylinder(d = 90, h = 12);   // 法兰 262..274
      translate([0,0,274]) cylinder(d = 50, h = head_top - 274); // 凸台 274..304
    }
    // 底面孔口 O 圈槽 50×3
    if (grooves) translate([0,0,262]) difference() {
      cylinder(d = 56.8, h = 2.3);
      translate([0,0,-0.5]) cylinder(d = 50.2, h = 3);
    }
    // 连杆孔 Ø10.4
    translate([0,0,261.9]) cylinder(d = 10.4, h = head_top - 262 + 0.2);
    // 杆密封沉孔 Ø14.4×2
    translate([0,0,302]) cylinder(d = 14.4, h = 2.2);
    // 法兰 2× Ø6.6 @ x=±38（避开摇臂支架）
    for (s = [-1, 1]) translate([s*38, 0, 261.9]) cylinder(d = 6.6, h = 13);
    // 压盖 2× M3 底孔 @ x±11, y0
    for (s = [-1,1]) translate([s*11, 0, 296]) cylinder(d = 3.2, h = 9);
    // 底面倒角
    translate([0,0,261.9]) cylinder(d1 = 90.6, d2 = 90, h = 0.6);
  }
}

// ---------------- 压盖 gland ----------------
module gland() {
  difference() {
    union() {
      translate([0,0,304]) cylinder(d = 30, h = 3);
      translate([0,0,302.2]) cylinder(d = 14.2, h = 2); // 压 O 圈的小凸台
    }
    translate([0,0,301]) cylinder(d = 10.4, h = 7);
    for (s = [-1,1]) translate([s*11, 0, 303]) cylinder(d = 3.3, h = 5);
  }
}

// ---------------- 摇臂支架 bracket ----------------
module bracket() {
  difference() {
    union() {
      translate([-21, 27, 274]) cube([42, 24, 10]);              // 底板 274..284
      for (s = [-1, 1]) {
        translate([s*11 + (s > 0 ? 0 : -10), 32, 284]) cube([10, 24, 76]); // 耳板 284..360
      }
    }
    // 轴承座 Ø26（贯通两耳，同轴）
    translate([0, 40, 345]) rotate([0,90,0]) cylinder(d = bearing_d + 0.05, h = 44, center = true);
    // 底板 2× Ø6.6
    for (yy = [32, 42]) translate([0, yy, 273]) cylinder(d = 6.6, h = 12);
  }
}

// ---------------- 摇臂 lever（中位水平）----------------
module lever() {
  difference() {
    union() {
      // 臂板 y=-120..40，宽 20，厚 10
      translate([-10, -120, 340]) cube([20, 160, 10]);
      // 支点毂 Ø26 × 22
      translate([0, pivot_y, lever_z]) rotate([0,90,0]) cylinder(d = 26, h = 20, center = true);
      // 手柄端圆头
      translate([0, -120, lever_z]) rotate([0,90,0]) cylinder(d = 20, h = 20, center = true);
    }
    // 销孔 Ø10
    translate([0, pivot_y, lever_z]) rotate([0,90,0]) cylinder(d = 10.05, h = 30, center = true);
    // 连杆销孔 Ø6.05 @ y=0（销固定在摇臂上，叉头开横槽）
    translate([-12, 0, lever_z]) rotate([0,90,0]) cylinder(d = 6.05, h = 24);
  }
}

// ---------------- 支点销 pivot pin ----------------
module pivot_pin() {
  translate([0, 40, 345]) difference() {
    union() {
      translate([-25, 0, 0]) rotate([0,90,0]) cylinder(d = 16, h = 4);    // 头 -25..-21
      translate([-21, 0, 0]) rotate([0,90,0]) cylinder(d = 9.98, h = 44); // 轴 -21..23
    }
    translate([21.2, 0, 0]) rotate([0,90,0]) difference() {              // 卡簧槽
      cylinder(d = 9.99, h = 1.2);
      translate([0,0,-0.5]) cylinder(d = 9.0, h = 2.2);
    }
  }
}

// ---------------- 出水嘴 spout ----------------
module spout(grooves = true) {
  difference() {
    union() {
      translate([-18, 30, 200]) cube([36, 8, 44]);          // 法兰 y30..38
      translate([-16, 38, 207]) cube([32, 38, 30]);         // 横臂 y38..76
      translate([0, 62, 172]) cylinder(d = 28, h = 43);      // 竖管
    }
    // 水平孔 Ø16 @ z222，y30..62
    translate([0, 30, 222]) rotate([-90,0,0]) cylinder(d = 16, h = 33);
    // 竖直孔 Ø16，z172..222
    translate([0, 62, 171]) cylinder(d = 16, h = 52);
    // 出水口倒角
    translate([0, 62, 171]) cylinder(d1 = 19, d2 = 16, h = 1);
    // 法兰 4× Ø4.5
    for (xx = [-13, 13]) for (zz = [207, 237])
      translate([xx, 30, zz]) rotate([-90,0,0]) cylinder(d = 4.5, h = 9);
    // 法兰背面 O 圈槽 25×3：ID25.5 / OD31.5，深 2.1
    if (grooves) translate([0, 30, 222]) rotate([-90,0,0]) difference() {
      cylinder(d = 31.6, h = 2.2);
      translate([0,0,-0.5]) cylinder(d = 25.2, h = 3);
    }
  }
}

// ---------------- 流体域（进水口→缸→出水嘴，无活塞/阀）----------------
module flow_body() {
  union() {
    base(); body(false); spout(false); translate([0,0,-1]) head(false);
    // 堵住杆孔（流体域封闭上端）
    translate([0,0,260]) cylinder(d = 10.6, h = 46);
  }
}

// ---------------- 装配 ----------------
module show_all() {
  color("#b8c2cc") base();
  color("#9aa6b2") body();
  color("#e0b84c") foot_poppet();
  color("#c46a3a") piston();
  color("#e08a4a") valve_plate();
  color("#777f88") rod();
  color("#8a939c") stop_sleeve();
  color("#8a939c") clevis();
  color("#a7b0b8") head();
  color("#cfd6dc") gland();
  color("#9aa6b2") bracket();
  color("#d9a441") lever();
  color("#6f7780") pivot_pin();
  color("#b8c2cc") spout();
}

PART = "all";
if (PART == "all") show_all();
if (PART == "base") base();
if (PART == "body") body();
if (PART == "foot_poppet") foot_poppet();
if (PART == "piston") piston();
if (PART == "valve_plate") valve_plate();
if (PART == "rod") rod();
if (PART == "stop_sleeve") stop_sleeve();
if (PART == "clevis") clevis();
if (PART == "head") head();
if (PART == "gland") gland();
if (PART == "bracket") bracket();
if (PART == "lever") lever();
if (PART == "pivot_pin") pivot_pin();
if (PART == "spout") spout();
if (PART == "flow_body") flow_body();
