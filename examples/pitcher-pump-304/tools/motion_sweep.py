#!/usr/bin/env python3
"""摇臂—连杆—活塞全行程扫掠（外部计算，导入为 run）。

机制：摇臂绕 (0,40,345) 的 X 轴摆动；连杆销固定在摇臂上（销心在 y=0、z=345），
销在叉头横槽内滑动；叉头/连杆/活塞随活塞作纯 Z 平移，平移量 dz = -40·sinθ。
因此这是"销-槽"副（1 转 + 1 移），内置 motion 工具只有 revolute/prismatic，无法一次表达，
按 docs/llm/engines.md 的规则：外部脚本算、`dsh-cad-import-run` 进场。

输出：out/runs/motion/trajectory.json + out/runs/motion/stl/*.stl + summary.json
"""
import json
import math
from pathlib import Path

import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parent.parent
STL = ROOT / "out" / "stl"
OUT = ROOT / "out" / "runs" / "motion"
(OUT / "stl").mkdir(parents=True, exist_ok=True)

PIVOT = np.array([0.0, 40.0, 345.0])
R_ROD = 40.0
THETA_MAX = math.degrees(math.asin(18.0 / R_ROD))  # ±26.7°，对应 36mm 行程
POSES = 25  # 24+ 位姿，末位姿包含

STATIC = ["base", "body", "head", "spout", "bracket", "gland", "foot_poppet"]
MOVING_GROUP = ["rod", "piston", "valve_plate", "stop_sleeve", "clevis"]


def load(name):
    m = trimesh.load(STL / f"{name}.stl", force="mesh")
    return m


def rot_x(deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def quat_x(deg):
    a = math.radians(deg) / 2
    return [math.sin(a), 0.0, 0.0, math.cos(a)]


def moved(mesh, R, t):
    m = mesh.copy()
    m.apply_transform(np.block([[R, t.reshape(3, 1)], [np.zeros((1, 3)), 1.0]]))
    return m


def main():
    meshes = {n: load(n) for n in STATIC + MOVING_GROUP + ["lever"]}
    # 叉头销来自标准件目录，局部系沿 +Z、z 0..30：转到世界 (0,0,345)、轴沿 X
    pin_lib = trimesh.load(STL / "clevis_pin_lib.stl", force="mesh")
    R90 = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], dtype=float)  # Ry(+90): (x,y,z)->(z,y,-x)
    pin_w = pin_lib.copy()
    pin_w.apply_transform(np.block([[R90, np.array([[0.0], [0.0], [345.0]])], [np.zeros((1, 3)), 1.0]]))
    meshes["clevis_pin"] = pin_w
    piston_group = trimesh.boolean.union([meshes[n] for n in MOVING_GROUP])
    piston_group.export(OUT / "stl" / "piston_assembly.stl")
    for n in STATIC + ["lever", "clevis_pin"]:
        meshes[n].export(OUT / "stl" / f"{n}.stl")

    # 静态件合并成一份，用于快速求干涉（报告仍可细分到块）
    static_union = trimesh.boolean.union([meshes[n] for n in STATIC])

    rows = []
    worst = 0.0
    for i in range(POSES):
        theta = -THETA_MAX + (2 * THETA_MAX) * i / (POSES - 1)
        R = rot_x(theta)
        t_lever = PIVOT - R @ PIVOT
        lever = moved(meshes["lever"], R, t_lever)
        pin = moved(meshes["clevis_pin"], R, t_lever)
        dz = -R_ROD * math.sin(math.radians(theta))
        piston = moved(piston_group, np.eye(3), np.array([0.0, 0.0, dz]))

        # 1) 摇臂 + 销 对 静态件
        v1 = 0.0
        for name in STATIC:
            inter = trimesh.boolean.intersection([lever, meshes[name]])
            v1 += max(0.0, float(inter.volume)) if not inter.is_empty else 0.0
            inter = trimesh.boolean.intersection([pin, meshes[name]])
            v1 += max(0.0, float(inter.volume)) if not inter.is_empty else 0.0
        # 2) 活塞组 对 静态件
        v2 = 0.0
        for name in STATIC:
            inter = trimesh.boolean.intersection([piston, meshes[name]])
            v2 += max(0.0, float(inter.volume)) if not inter.is_empty else 0.0
        # 3) 摇臂对活塞组（叉头跨在摇臂上，销在槽里）
        inter = trimesh.boolean.intersection([lever, piston])
        v3 = max(0.0, float(inter.volume)) if not inter.is_empty else 0.0
        v = v1 + v2 + v3
        worst = max(worst, v)
        rows.append({
            "pose": i, "thetaDeg": round(theta, 3), "pistonDzMm": round(dz, 3),
            "interferenceMm3": round(v, 4),
            "leverVsStatic": round(v1, 4), "pistonVsStatic": round(v2, 4),
            "leverVsPiston": round(v3, 4),
        })

    # 轨迹（面板回放）：frames = [x,y,z,qx,qy,qz,qw]
    times, lever_frames, pin_frames, piston_frames = [], [], [], []
    for r in rows:
        theta = r["thetaDeg"]
        R = rot_x(theta)
        t = PIVOT - R @ PIVOT
        q = quat_x(theta)
        times.append(round(r["pose"] / 24.0, 4))
        lever_frames.append([*t.tolist(), *q])
        pin_frames.append([*t.tolist(), *q])
        piston_frames.append([0.0, 0.0, r["pistonDzMm"], 0, 0, 0, 1])
    ident = [[0, 0, 0, 0, 0, 0, 1]] * len(times)
    parts = [
        {"name": n, "bodyType": "fixed", "frames": ident} for n in STATIC
    ] + [
        {"name": "lever", "bodyType": "dynamic", "frames": lever_frames},
        {"name": "clevis_pin", "bodyType": "dynamic", "frames": pin_frames},
        {"name": "piston_assembly", "bodyType": "dynamic", "frames": piston_frames},
    ]
    traj = {
        "times": times,
        "parts": parts,
        "events": [
            {"timeSec": 0.0, "label": "下止点 θ=-26.7° / 活塞 z=60"},
            {"timeSec": 0.5, "label": "中位 θ=0 / 活塞 z=78"},
            {"timeSec": 1.0, "label": "上止点 θ=+26.7° / 活塞 z=96"},
        ],
    }
    # —— 同一脚本里的两个对照 ——
    # 负对照：把摇臂整体下移 40mm，应报出干涉（证明布尔链不是恒 0）
    R = rot_x(0.0)
    t = PIVOT - R @ PIVOT + np.array([0.0, 0.0, -40.0])
    neg = trimesh.boolean.intersection([moved(meshes["lever"], R, t), meshes["head"]])
    neg_vol = max(0.0, float(neg.volume)) if not neg.is_empty else 0.0
    # 底阀全开：阀芯抬 8mm，活塞在 BDC，阀顶 54 vs 活塞下法兰 55
    poppet_open = meshes["foot_poppet"].copy()
    poppet_open.apply_translation([0, 0, 8])
    piston_bdc = moved(piston_group, np.eye(3), np.array([0.0, 0.0, -18.0]))
    ov = trimesh.boolean.intersection([poppet_open, piston_bdc])
    open_vol = max(0.0, float(ov.volume)) if not ov.is_empty else 0.0
    controls = {"negativeControlLeverIntoHeadMm3": round(neg_vol, 3),
                "footPoppetOpenVsPistonBdcMm3": round(open_vol, 4)}

    (OUT / "trajectory.json").write_text(json.dumps(traj, ensure_ascii=False, indent=1))
    summary = {
        "poses": POSES,
        "thetaRangeDeg": [-THETA_MAX, THETA_MAX],
        "strokeMm": 36.0,
        "worstInterferenceMm3": round(worst, 4),
        "controls": controls,
        "rows": rows,
    }
    (OUT / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    print(json.dumps({
        "poses": POSES, "thetaRangeDeg": [round(-THETA_MAX, 3), round(THETA_MAX, 3)],
        "strokeMm": 36, "worstInterferenceMm3": round(worst, 4),
        "worstPose": max(rows, key=lambda r: r["interferenceMm3"]),
        "controls": controls,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
