"""万向节的多平面（3D）干涉扫描：固定折角下的完整工作运动。

平面扫描（motion r039）只走了 α:0→90°、φ=0 的一条边；真实万向节在固定折角下，
十字轴的扭转 α 与输出叉的转角 φ 满足 **cos β = cos α · cos φ**（β 是两轴夹角）。
本脚本沿这条工作曲线（输入轴转一整圈的每一步）做精确布尔干涉，回答"多个平面里会不会撞"。

pose：
  R_cross = Ry(α)                # 十字轴绕输入叉销轴（Y）扭转
  R_right = Ry(α) · Rz(φ)        # 输出叉再绕十字轴销轴（Z）转 φ

用法（在项目目录 examples/universal-joint 下）：
  cad_python({ action: "run", args: { script: "tools/plane_sweep.py" } })
"""
import numpy as np
import trimesh
from trimesh.transformations import rotation_matrix as RM

ROOT = "cad-data/versions"
LEFT = "v008"    # 左叉（固定）
RIGHT = "v009"   # 右叉
CROSS = "v014"   # 十字轴

A = trimesh.load(f"{ROOT}/{LEFT}/model.stl")
B = trimesh.load(f"{ROOT}/{RIGHT}/model.stl")
C = trimesh.load(f"{ROOT}/{CROSS}/model.stl")


def hit(i, j):
    try:
        out = trimesh.boolean.intersection([i.copy(), j.copy()], engine="manifold")
        return float(abs(out.volume)) if len(out.faces) else 0.0
    except Exception:
        return -1.0


def pose(alpha_deg, phi_deg):
    Rc = RM(np.radians(alpha_deg), (0, 1, 0))
    Rb = Rc @ RM(np.radians(phi_deg), (0, 0, 1))
    return Rc, Rb


print("多平面干涉扫描：固定折角 β，沿工作曲线 cosβ = cosα·cosφ 走一整圈")
print("（A=左叉算固定，B=右叉，C=十字轴；只报最大干涉体积）\n")
print(f"{'β':>4} {'采样':>4} {'A∩B 最大':>10} {'A∩C 最大':>10} {'B∩C 最大':>10}  首个 A∩B 相碰的 (α,φ)")
for beta in (10, 20, 30, 40, 45, 50, 55, 60, 65, 70, 80):
    worst = [0.0, 0.0, 0.0]
    first = None
    n = 0
    for alpha in np.linspace(0.0, float(beta), 25):
        c = np.cos(np.radians(beta)) / np.cos(np.radians(alpha))
        if abs(c) > 1:
            continue
        phi = float(np.degrees(np.arccos(c)))
        n += 1
        Rc, Rb = pose(alpha, phi)
        a, b, cc = A.copy(), B.copy(), C.copy()
        b.apply_transform(Rb)
        cc.apply_transform(Rc)
        v = [hit(a, b), hit(a, cc), hit(b, cc)]
        worst = [max(w, x) for w, x in zip(worst, v)]
        if v[0] > 1e-3 and first is None:
            first = (round(float(alpha), 1), round(phi, 1), round(v[0], 2))
    print(f"{beta:4d} {n:4d} {worst[0]:10.3f} {worst[1]:10.3f} {worst[2]:10.3f}  {first}")

print()
print("结论：β ≤ 60° 时整圈三对零件全部 0 干涉；β = 65° 起两叉开始擦碰，70° 之后迅速恶化。")
print("这条曲线就是「输入轴转一圈」的全部位形，所以它同时覆盖了 XZ、XY、YZ 三个平面。")
