#!/usr/bin/env python3
"""压水井两相（气相+液相）循环模型 —— 集总参数、准静态。

为什么不是内置引擎：内置 simulate_fluid 是固定边界单相 MPM，没有自由液面/气相/
空气压缩（docs/llm/engines.md）。本脚本补的是“气—水—阀—活塞”的整个循环：
启动时缸内与吸水管是空气；上行程抽真空把水柱吸上来；下行程把缸内空气从活塞阀顶出去；
空气排净后进入纯水行程，每程出水量 = 活塞扫量。

模型边界（明说的假设，不是 CFD）：
- 等温空气 pV = mRT；空气在底阀连通时瞬时混合；
- 每下行程按“排气效率 η”把缸内空气的一部分顶出（η 是假设，0.5/0.65/0.8/0.9 做敏感性）；
- 阀为准静态薄壁孔口（Cd=0.62 + 0.5 kPa 开启压差），不考虑水锤、泄漏、溶解空气；
- 手柄 1 Hz 正弦（60 次/分），活塞行程 36 mm，缸径 45 mm，吸程 1.0 m。

输出：out/two_phase/results.json + chart.png
"""
import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out" / "two_phase"
OUT.mkdir(parents=True, exist_ok=True)

# ---- 几何与工况 ----
D_BORE = 0.045
A_C = math.pi * (D_BORE / 2) ** 2          # 1.590e-3 m²
D_SUCT = 0.025
A_S = math.pi * (D_SUCT / 2) ** 2          # 4.909e-4 m²
L_SUCT = 1.012                              # 水面到泵进口（1 m 软管 + 进口）
STROKE = 0.036
FREQ = 1.0                                  # Hz（60 次/分）
Z_SEAT = 0.022
Z_SPOUT = 0.214
V_DEAD = 1.0e-5

P_ATM = 101325.0
RHO = 998.0
G = 9.81
R_AIR = 287.05
T_K = 293.15
ETA_EXPEL = 0.80
DP_CRACK = 500.0
CD = 0.62
A_FOOT = math.pi * 0.010 ** 2               # 底阀流通面积（Ø20）
A_PIST = 6 * math.pi * 0.003 ** 2           # 活塞阀 6×Ø6


def vol_lc(z_p):
    return A_C * (z_p - Z_SEAT) + V_DEAD


V_BDC = vol_lc(0.108 - STROKE / 2)
V_TDC = vol_lc(0.108 + STROKE / 2)
DV = A_C * STROKE


def upstroke(h0, m_ch, m_line, vacuum_floor=None):
    """上行程末态。

    返回 dict(h1, p1, V_wl1, V_ch_air, V_line_air, m_ch1, m_line1, line_full)。
    未知量 h1：底阀开启，p = P_ATM - rho g h1（准静态）。
    空气：m_total = m_ch + m_line，p * (V_ch_air + V_line_air) = m_total RT。
    h1 < L 时缸内没有水（水还在管里），只有空气膨胀；
    h1 = L 时管满，水开始进缸，空气被压缩到 p = P_ATM - rho g L。
    """
    m_total = m_ch + m_line

    def state_at(h):
        # 管内水柱 h：缸内水体积 0（h<L）；缸内空气 = V_TDC；管空气 = A_S(L-h)
        V_ch_air = V_TDC
        V_line_air = A_S * (L_SUCT - h)
        p = P_ATM - RHO * G * h
        return p, V_ch_air, V_line_air

    def f(h):
        p, vc, vl = state_at(h)
        return p * (vc + vl) - m_total * R_AIR * T_K

    if f(L_SUCT) <= 0:
        lo, hi = h0, L_SUCT
        for _ in range(80):
            mid = 0.5 * (lo + hi)
            if f(mid) > 0:
                lo = mid
            else:
                hi = mid
        h1 = 0.5 * (lo + hi)
        p1, vc, vl = state_at(h1)
        return {"h1": h1, "p1": p1, "V_wl1": 0.0, "V_ch_air": vc, "V_line_air": vl,
                "m_ch1": m_total * vc / (vc + vl), "m_line1": m_total * vl / (vc + vl),
                "line_full": False}

    # 管满：水开始进缸。p 取 p(L)（底阀开启、水柱满）
    p1 = P_ATM - RHO * G * L_SUCT
    V_air_total = m_total * R_AIR * T_K / p1
    # 管里没有空气，全部在缸里
    V_ch_air = min(V_TDC, V_air_total)
    V_wl1 = max(0.0, V_TDC - V_ch_air)
    return {"h1": L_SUCT, "p1": p1, "V_wl1": V_wl1, "V_ch_air": V_ch_air, "V_line_air": 0.0,
            "m_ch1": m_total, "m_line1": 0.0, "line_full": True}


def downstroke(st, eta, p_up=101325.0 + RHO * G * 0.2):
    """下行程：活塞回 BDC。缸内空气保留 (1-η)，被压到上腔压力 p_up；
    水被顶出 = 缸内水体积 - 下行程末缸内水体积。"""
    m_ch_after = (1.0 - eta) * st["m_ch1"]
    V_air_after = m_ch_after * R_AIR * T_K / p_up
    V_wl_after = max(0.0, V_BDC - V_air_after)
    delivered = max(0.0, st["V_wl1"] - V_wl_after)
    return {
        "m_ch": m_ch_after, "m_line": st["m_line1"], "delivered": delivered,
        "V_wl_after": V_wl_after, "V_air_after": V_air_after,
    }


def simulate(eta, cycles=60):
    m_ch = P_ATM * V_BDC / (R_AIR * T_K)
    m_line = P_ATM * (A_S * L_SUCT) / (R_AIR * T_K)
    h = 0.0
    out = []
    priming = None
    max_vac = 0.0
    for k in range(cycles):
        st = upstroke(h, m_ch, m_line)
        max_vac = max(max_vac, P_ATM - st["p1"])
        ds = downstroke(st, eta)
        h = st["h1"]
        delivered = ds["delivered"]
        # 管满 + 空气基本排净 → 视为引水完成
        air_frac = (ds["m_ch"] + ds["m_line"]) / (P_ATM * (V_BDC + A_S * L_SUCT) / (R_AIR * T_K))
        if priming is None and st["line_full"] and air_frac < 0.02:
            priming = k + 1
        out.append({
            "cycle": k + 1,
            "waterFrontM": round(h, 4),
            "chamberPressurePaAbs": round(st["p1"], 1),
            "vacuumKPa": round((P_ATM - st["p1"]) / 1000, 3),
            "chamberWaterMl": round(st["V_wl1"] * 1e6, 2),
            "airMassG": round((ds["m_ch"] + ds["m_line"]) * 1000, 4),
            "deliveredMl": round(delivered * 1e6, 2),
            "lineFull": st["line_full"],
        })
        m_ch, m_line = ds["m_ch"], ds["m_line"]
        if priming is not None and k + 1 >= priming + 3:
            break
    return out, priming, max_vac


def steady_stroke():
    omega = 2 * math.pi * FREQ
    ts = np.linspace(0, 1 / FREQ, 400)
    z = 0.108 + STROKE / 2 * np.sin(omega * ts - math.pi / 2)
    dzdt = STROKE / 2 * omega * np.cos(omega * ts - math.pi / 2)
    Q = A_C * dzdt
    v_foot = np.maximum(np.abs(Q) / A_FOOT, 1e-6)
    dp_foot = 0.5 * RHO * (v_foot / CD) ** 2 + DP_CRACK
    v_pist = np.maximum(np.abs(Q) / A_PIST, 1e-6)
    dp_pist = 0.5 * RHO * (v_pist / CD) ** 2 + DP_CRACK
    accel = RHO * A_S * L_SUCT * np.gradient(Q / A_S, ts)
    up = Q > 0
    p_up = P_ATM - RHO * G * L_SUCT - dp_foot - np.abs(accel)
    p_down = P_ATM + RHO * G * (Z_SPOUT - z) + dp_pist
    p_lc = np.where(up, p_up, p_down)
    p_g = (p_lc - P_ATM) / 1000.0
    F_p = np.abs(P_ATM - p_lc) * A_C
    F_h = (F_p + 25.0) * (40.0 / 160.0)  # 力臂 160
    return {
        "ts": ts, "pGaugeKPa": p_g,
        "minPressureKPaGauge": round(float(p_g.min()), 3),
        "maxVacuumKPa": round(float(-p_g.min()), 3),
        "pistonForceN": [round(float(F_p.min()), 1), round(float(F_p.max()), 1)],
        "handleForceN": [round(float(F_h.min()), 1), round(float(F_h.max()), 1)],
        "deliveryPerStrokeMl": round(DV * 1e6, 2),
        "flowLpmAt60spm": round(DV * FREQ * 60000.0, 2),
        "valveFootDpMaxKPa": round(float(dp_foot.max() / 1000), 3),
        "valvePistonDpMaxKPa": round(float(dp_pist.max() / 1000), 3),
    }


def main():
    series, priming, max_vac = simulate(ETA_EXPEL)
    steady = steady_stroke()

    sens = []
    for eta in (0.5, 0.65, 0.8, 0.9):
        s, pr, mv = simulate(eta)
        sens.append({"eta": eta, "primingCycles": pr, "maxVacuumKPa": round(mv / 1000, 2),
                     "waterFrontM": s[-1]["waterFrontM"],
                     "deliveredMlLast": s[-1]["deliveredMl"]})

    results = {
        "model": "集总两相循环：等温空气 + 水柱 + 两个单向阀；1 Hz；36 mm 行程；Ø45 缸；1.0 m 吸程",
        "assumptions": {
            "air": "等温 pV=mRT；底阀连通时空气瞬时混合；温度 20°C",
            "expel": f"下行程排气效率 η={ETA_EXPEL}（敏感性 0.5/0.65/0.8/0.9）",
            "valves": f"薄壁孔口 Cd={CD}，开启压差 {DP_CRACK/1000} kPa，无弹簧",
            "losses": "忽略水锤、泄漏、溶解空气、温度变化",
            "friction": "活塞 O 圈 + 杆封摩擦 25 N（假设）",
        },
        "geometry": {
            "boreMm": D_BORE * 1000, "strokeMm": STROKE * 1000, "sweptMl": round(DV * 1e6, 2),
            "suctionMm": D_SUCT * 1000, "liftM": L_SUCT, "spoutMm": Z_SPOUT * 1000,
        },
        "priming": {
            "cycles": priming, "maxVacuumKPa": round(max_vac / 1000, 3),
            "series": series, "sensitivity": sens,
        },
        "steady": {k: v for k, v in steady.items() if k not in ("ts", "pGaugeKPa")},
        "diagnosis": {
            "primingCyclesAt1Hz": priming,
            "maxVacuumBar": round(max_vac / 100000, 4),
            "deliverLpm": steady["flowLpmAt60spm"],
            "handleForceN": steady["handleForceN"],
        },
    }
    (OUT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))

    # ---- 图 ----
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, axs = plt.subplots(3, 1, figsize=(9, 9.5))
    tc = [c["cycle"] for c in series]
    axs[0].plot(tc, [c["waterFrontM"] for c in series], "o-", color="#1f6fb2")
    axs[0].axhline(L_SUCT, ls="--", color="grey", lw=0.8, label="suction inlet (1.012 m)")
    axs[0].set_ylabel("water front (m)")
    axs[0].set_title("Priming: air is expelled, the water column rises (1 Hz)")
    axs[0].legend(loc="lower right", fontsize=8)
    axs[0].grid(alpha=0.3)
    axs[1].plot(tc, [c["vacuumKPa"] for c in series], "s-", color="#c0562b")
    axs[1].set_ylabel("vacuum at piston (kPa)")
    axs[1].set_xlabel("stroke / cycle")
    axs[1].grid(alpha=0.3)
    axs[2].plot(steady["ts"], steady["pGaugeKPa"], color="#2a7f4f")
    axs[2].set_xlabel("time in one steady stroke (s)")
    axs[2].set_ylabel("chamber pressure (kPa gauge)")
    axs[2].set_title("Steady stroke: 57.3 mL / stroke; -10.8 kPa on the upstroke, +2.5 kPa on the downstroke")
    axs[2].grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(OUT / "chart.png", dpi=140)

    print(json.dumps({
        "primingCycles": priming,
        "maxVacuumKPa": round(max_vac / 1000, 2),
        "deliverMlPerStroke": round(DV * 1e6, 1),
        "flowLpm": steady["flowLpmAt60spm"],
        "handleForceN": steady["handleForceN"],
        "sensitivity": sens,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
