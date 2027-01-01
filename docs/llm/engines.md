[English](../en/llm/engines.md) | 中文

# 引擎边界：它们模型什么，不能回答什么

五个引擎，五种“能信”的范围。**运动/物理不报告力或扭矩；流体（MPM）不报告流固耦合力；LBM 只报告末态流体阻力 `physical.dragN`，不报告驱动扭矩、功率或效率；应力报告反力与截面力，但那不是安全系数，也不是驱动扭矩或功率。没有一个能替代认证。** 轴向弹簧/卡扣的静力不在这五个引擎里，而在 `cad_assembly` (`action: "check"`) 的 `spring-behaviour` / `snap-fit` 静态契约检查中；它不是动力学、接触或疲劳。

## 回放：运动的默认表达方式

每条仿真运行都会把 `runs/<id>/trajectory.json`（流体是 `frames.json` + 帧二进制）写进 run 目录，**面板打开 rNNN 运行的舞台直接读这些文件**（导航「仿真」段或整机「功能仿真」页的选择器都能到）：可暂停、拖动、带事件标记和曲线。工具回复里带 `runId` 与 `playback`，把用户指到那里即可——照抄 `playback`，不要自己描述导航。

**齿轮 run 的“穿透 0”不是齿面证据。** 用 physics 的 `gear` 关节时该对的接触是**关闭**的（比率是给定约束），所以 `penetration 0` 是构造出来的；`metrics.gearContactsDisabled` 列出这些对，report 里也有一条专门的 note。要证明齿面不打架，用**不带 gear 关节的接触 run**，或 `cad_assembly` (`action: "validate"`)。求解器可用 `solverIterations`（默认 4）和 `ccdSubsteps`（默认 1）调，生效值回显在 `metrics.solver`——但薄齿 + 0.03mm 侧隙这类几何，调参未必有用，报告里该怎么判就怎么写。

**外部脚本算出的轨迹用 `dsh-cad-import-run` 进场**（`--trajectory` + 可选 `--stl-dir`），它和工具写的 run 走同一个写入器、同一把锁、同一个索引；导入默认记 `check`（场地没见证计算过程）。所以“工具做不到这个仿真”时，正确动作是**用脚本算、再导入**，而不是去改插件源码。

**图片是快照，运动是回放。** 自己生成 GIF 或帧序列会造出第二条通道：面板不能暂停它、不能标注它，也无法和报告里的数字对齐。现有通道表达不了时要说出来，并指出缺什么——不要另造一个。

## 运动（`cad_simulate` action `motion`）

- **运动学 + 精确干涉时间线**，没有重力。它回答“按这个驱动，零件会不会撞、行程够不够”。
- **绕 pivot 转，不绕世界原点。** 语料里的零件是世界坐标，仿真体从 (0,0,0) 开始；工具会把几何重基到 pivot（默认：第一个命名它的 joint 的 anchor，否则几何中心），否则 z=265 的齿轮会绕 265mm 的臂摆。`pivots` 回报实际用的 pivot。
- **关节锚点先量后跑。** 每个 joint 的 anchor 间隙在步进前测量；超过 2mm 直接拒绝并报两个 anchor 的位置。`initialJointGaps` / `jointToleranceMm` 在回复里；拒绝意味着你的 anchor 或 placement 不一致，**不要靠调大容差绕过**。
- **不同朝向的件之间的关节要逐体轴。** `axis` 是“两个 body 用同一个局部向量”，只在两件坐标系平行时正确；旋转过的件用 `axisA` + `axisB`，或 `axisWorld`（工具换算到各自局部系）。r001 的 105mm 漂移就是“文件系当世界系 + 单轴”两件事叠出来的；修正后同一批 STL 是 0mm。
- **干涉覆盖是判定的一部分。** 每次运行至少 24 个采样位姿，且必采最终位姿；`interferenceChecks` / `samplingSatisfied` / `maxSampleGapDeg` 回报覆盖。**0 次检查不是 0 碰撞。** 行程太小放不下 24 位姿时判 `check`，不判 pass。
- **默认回复被裁过（2026-12-01）。** 超过 8 条时，facade 默认只回前 8 个 `interferenceEvents` + `interferenceSummary`（唯一对数、首/末时间、最差事件），并给 `gears` / `jointExemptions` / `initialJointGaps` / `geometrySuspects` 等明细列表设上限；`includeEvents: true` 回全量，`maxEvents` 可调（1–50）；不超过上限时原样返回。完整时间线仍在 run 的 `report.json`。
- **revolute pair 默认不报**——那是轴承。`scanJointPairs: true` 把它们放进时间线：落在声明的 `overlapEnvelope` 内且声明 `fit` 的重叠列为配合（`jointFitsUnresolved` 仍会 gate），胶囊外仍是干涉。每条事件带 `overlapBboxMm`（min/max XYZ），扫掠碰撞不必重跑就能定位。
- **`cycles` 接受小数。** 摆杆 ±14° 只扫 0.078 圈；整圈会变成风车并撞上一切。
- **`drive` 是运动学：它规定曲柄转角，不解决接触传力。** 它回答“连杆会不会撞、行程够不够”，不回答“电机带不带得动”——后者是 `cad_simulate` (`action: "physics"`) 的 `motor`。
- **没有曲柄也能跑。** `drive` 是可选的：全部运动件都是 `oscillators`（规定轨迹的导向件/阀门）时不需要曲柄，时间基取**振荡周期**；回复里 `hasCrank: false`。只有“既无 drive 又无 oscillator”才拒绝——那意味着什么都不动。
- **motion 也支持 `gear` 关节。** `type: "gear"` + `ratio` + 各自的 `axisA`/`axisB`，不需要 anchor。和 physics 一样是**规定**的传动比（每步投影从动件姿态），不传扭矩；`metrics.gears` 回报 `turnsA` / `turnsB` / `measuredRatio` / `agrees`，有 gear 但没转起来时 run 不能 pass。区别在碰撞口径：physics 的 gear pair 是 `contactsDisabled`，motion 的 gear pair **仍进干涉时间线**，用来回答“这个比率下齿会不会撞”。
- **闭环是事实，不是判定。** `closedLoop` / `loopJoints` 由关节图的 union-find 给出：树为 false / []，罗伯威尔天平（5 件 6 铰）为 true / 2 个闭合边。闭环可以 pass——它只是让读者不必自己重推连通性。
- **几何合理性是事实，不是判定。** 每个零件对最近零件的间隙 ÷ 自身包围盒对角线 > 5 → `离群`；≤ 24 个三角面 → `简单盒体`。两者都**不改变** pass/fail，但 `geometrySuspects` 非空时，“干涉 0 次”可能什么都没证明：fructose r013 的两个假件停在 500mm 外，报告照样通过。规则本身写在 `geometrySuspectRule` 里随结果一起返回。

## 物理（`cad_simulate` action `physics`）

- **刚体 + 重力**；回答“会不会倒、能不能停住”。
- **坡度用 `tiltDeg`，不要手算重力向量。** `tiltDeg: 5` 绕 `[0,1,0]` 倾斜 5°；只有 `tiltDeg` 说不出的方向才显式传 `gravity`。
- **“滑块在重力下会不会滑？”看 `staticFriction`，不是看求解器。** 给 prismatic joint `staticFriction: μ`，报告会给准静态保持分析（μ·m·|g⊥| vs m·|g∥|），并标明是解析的；不给就是纯约束，滑块永远掉，说明不了设计。
- **prismatic joint 只检查“垂直于轴”的漂移**；沿轴滑动是关节在工作，不是漂移。
- **碰撞体按凸性分流。** 凸件用 hull，凹件（叉口、托盘腔、多壳研究体）用精确 trimesh。单个凸包会把凹腔填实：罗伯威尔 r002 的托盘/边杆在 t=0 真实重叠 0mm³，凸包却在每个上铰链重叠 12,140mm³、每个下铰链 3,937mm³——求解器把它当深穿透，把盘甩出叉口。`colliders` 回报每个件实际用了哪种。
- **关节两端默认不碰撞。** 轴承本来就是“设计好的重叠”，不是穿模；`contactsDisabled` 列出关掉的 pair。只有“挡块确实要在这一对上碰撞”才传 `jointContacts: true`。
- **t=0 装配门禁。** 关节锚点间隙 > 2mm 直接拒绝，列出每个关节和两侧世界坐标（`initialJointGaps` / `jointToleranceMm`）；不要靠调大容差绕过。与 motion 同一条规则。
- **闭环是事实，不是判定。** `closedLoop` / `loopJoints` 由关节图给出；闭环可以 pass，报告只是显式说出连通性。
- **不同朝向的件之间的关节要逐体轴。** `axis` 是“两个 body 用同一个局部向量”，只在两件坐标系平行时正确；旋转过的件用 `axisA` + `axisB`，或 `axisWorld`（工具换算到各自局部系）。r002 的上横梁 [90,0,0] 用单 `axis` 会把整个框架拧掉。
- **倾倒相对“ authored 姿态”算，不相对世界 up。** 一个本来就 90° 装着的横梁不是 t=0 就倒了；30° 标事件，60° 才置 `fellOver`。
- **要它转，必须给 `motor`。** 没有电机时唯一的运动输入是 `initialAngularVelocity`——那是**冲量不是驱动**：减速器那次给蜗杆 30 rad/s，它走 7.5°、吃光 0.056mm 侧隙、撞上第一个齿面就停住，六帧关键帧是同一个位姿。那不是“打滑”，是“没人驱动它”。revolute joint 上给 `motor: { targetVelocityRadPerSec, maxTorqueNm }`，它会持续驱动；`metrics.motors` 回报指令值 vs 实测值（`measuredRadPerSec` / `turnedDeg` / `reachedTarget`），卡死会同时写进 `notes`。
- **传动比是约束，不是接触结果。** `joints: [{ type: 'gear', bodyA, bodyB, ratio, axisA, axisB }]` 规定“A 转一圈 B 转多少圈”（带符号；外啮合 = −z_A/z_B，12:1 蜗杆 = −1/12）。它精确且与时间步无关，因为它是**规定**的、不是解出来的——`metrics.gears` 会印出这次跑出来的比率，它等于你给的。两条边界：不传扭矩（打滑不在范围内），且这一对**不参与碰撞**（因此出现在 `contactsDisabled` 里）。“齿到底咬不咬得动”是**去掉 gear 关节**的接触 run；“这个比率下会不会撞”是 `cad_simulate` (`action: "motion"`) 的精确干涉时间线。
- **摩擦系数要自己声明，默认 0.5 没人选过。** 每个零件可给 `friction`，实际生效值在 `metrics.frictions` 里回读。单头蜗杆升角 7.1°：μ=0.5 对应摩擦角 26.6°，深度自锁（η≈19%）；POM 对 POM 的 μ≈0.15 是另一台机器（η≈40%）。不声明 μ 的“它卡住了”，说的是 rapier 的默认值，不是你的设计。
- **`timestepSec` 是输入，1/60 只对慢速接触安全。** 表面速度 v mm/s 时每步走 v·dt；当它和间隙（0.03–0.15mm 侧隙）同量级，求解器会把齿面当成过盈。取 v·dt ≤ 间隙/10：4mm 节圆上 20 rad/s 的轴要 1/2000 量级。步数与耗时线性增长，`stepsRun` 回报实际用了多少步。
- **`maxTorqueNm` 是硬上限，也是“卡死”能成为结论的原因。** 单位 N·m（内部按 mm/mN 世界 ×1e6）；上限低于负载它就带不动，`reachedTarget:false`。实测边际带是真的：3 rad/s 的驱动配 5e-4 N·m 上限去拱 5.3e-4 N·m 的摆，只到 1.87 rad/s。上限为 0 或缺失会被拒绝——没有上限的电机不是任何东西的模型。
- **target 0 的电机是“刹车”不是“夹紧”。** 它是带力上限的速度伺服，恒定负载下仍会缓慢爬行；问“会不会停住”要用 `staticFriction` / `cad_assembly` (`action: "check"`)。
- **没有力/扭矩输出。** 电机是**输入**，不是测量：报告不告诉你传过去的扭矩、功率或效率。
- **同一条几何合理性检查也在这里跑。** 零件与最近零件的间隙 ÷ 自身对角线 > 5 报「离群」，≤24 面报「简单盒体」；`geometrySuspects` 非空说明"稳态穿透 0"可能只是因为它掉在一片空场里。不改变 pass/fail。

## 流体（`cad_simulate` action `fluid`）— **DEPRECATED（G0-0，2026-12-08）**

- **已冻结**：MPM 在内流场景没有位置（无自由液面、压力噪声大、唯一真实案例 r023 结果不可用）。
  **新问题一律用 `simulate_fluid_lbm`（action `lbm-fluid`）**；本入口只为兼容保留一个 minor，
  返回里带 `metrics.deprecated`，**不要把它的数字当成当前流体能力**。
- **固定边界 MPM**：流体在零件边界内流动；回答流向、死区、压降趋势。
- **没有流固耦合**：流体不推动零件，零件也不因流体变形。需要两者时拆成“刚体检查 + 流体检查”，或明说限制。
- **不是工业级 CFD**：不要拿它当验收数据。

## LBM（`cad_simulate` action `lbm` / `lbm-fluid`）

- **两个入口，能力不同。** `simulate_lbm`（action `lbm`）是**通道模板**：只有箱壁、没有 STL、只返回指标 JSON。
  `simulate_fluid_lbm`（action `lbm-fluid`）是**零件入口**：把 STL 体素化成固体、在它的空腔里跑，写 run/回放/裁决卡。
  “绕我的零件流动”用后者，不要用前者假装。
- **后端：`backend: "native"`（默认，numba/CPU，无 JAX/Warp/torch）或 `"xlb"`（test-only，只在测试环境装了才可用）；
  `"lettuce"` 是尚未安装的独立插件，会返回 `capability-missing`。**不要自行安装**，把 proposal 和体积交给用户。**
- **流向任意。** `flowAxis: x|-x|y|-y|z|-z`。几何被旋到 +x 再跑，帧/bounds/特征质心/切片 CSV**已经映回零件坐标**；
  同一根管子沿 x 和沿 z 的结果逐位相同，所以不要因为方向不同而怀疑数值。
- **驱动两种。** 速度入口（默认）或 `deltaPPa`（给定压差，流量是输出）。Δp 模式下 `reynolds` 只是**速度尺度锚**，
  实际 Re 看 `physical.reynoldsActual`；Δp 给大了 `physical.maxLatticeVelocity` 会顶到 0.1，超了要降尺度重跑。
- **开口可以多个。** `openings: ["+x","+z"]` 把箱体面声明成压力出口（三通/歧管）；结果给每个面的
  `openingFlux` 和 `openingBalanceRelative`。`-x` 是入口，不能声明成开口。**侧向进口、内部曲面上的孔还不支持。**
- **单位是推导值，不是实测值。** `physical` 块（U、Q、Δp、D_h、dt、dragN）由 Re、dx 和流体预设换算而来；
  引它的时候说“推导”，不要说“实测”。格点场本身仍是 `lattice`。
- **力是末态值。** `physical.dragN` 用动量交换法算固体受力，只读最后一帧；振荡工况会失真。
  高 Re 用 `les: true`（>Re 2000 建议开），但它会加涡黏，**不要**拿它去和层流剖面对齐。
- **能说什么、不能说什么。** 能说：通不通、死区/回流在哪、Δp 和 Q 的量级与趋势、改一个尺寸往哪个方向变。
  不能说：绝对精度、认证、自由液面/多相/空化、可压缩、瞬态运动边界、外流（开放边界尚未做对）。
- **`overallStatus: capability-missing` 是“没装/没接/被 profile 禁用”，不是失败结果。** 读
  `metrics.requestedBackend / fluidProfile / kind / license / sizeMB / proposal / fallback`；不要自行安装，
  也不要把 profile 禁用当成物理不行；把 proposal 和大小交给用户确认。
- **`overallStatus: diverged` 是发散，不是部分答案。** 不要说“大致上还行”。

## 应力（`cad_simulate` action `stress`）

- **线弹性、各向同性。** 它不知道 FDM 的层方向——通常最先断的那条——所以峰值不是安全系数。
- **不要问“最大单元应力”**：没有这个字段。曲率/缺口边界上它会随网格细化无界增长（实测 1.002 → 1.184，填充比加权也没修好）。
- **引 `criticalDistanceMm` 处的值**（表面内推一个声明距离；实际用的距离回报为 `effectiveSampleDistanceMm`），即 `stats.peakAtDeclaredDistanceMPa`。`surfaceExtrapolatedMPa` 是更高的估计，只有同时通过自身拟合检查与跨分辨率检查（`extrapolationCrossResolutionPct`）才可引——R² 好不够：圆角上 R² 0.90 时两套网格差了 17%。`runConvergence: false` 会让所有区域不可信：稳定性检查是峰值主张的一部分。
- **先声明工况**（supports + loads；`includeSelfWeight` 默认 true，`loads` 可省略；`supports:[{ground:true}]` 固定最低 z 面，是 held face，不是摩擦/单边接触）。`loadCase` 报 `gravity` / `service` / `combined`；`selfWeight.totalWeightN` 是 ρVg，不是应力。unsupported load 是刚体模态，会被拒绝，不是糊过去。可引的积分：反力、截面 `axialForceN` / `shearN` / `momentNmm`、`areaMm2`、`secondMomentMm4`，以及 `checks.equilibriumErrorPct` / `energyBalancePct`（机器精度，不依赖答案对）。
- **`trustworthy` / `whyUntrustworthy` 决定能不能引。** 不可信的区域，位置和数值都不要引；细化 `dxMm`。薄于体素的构件会被抹厚、读起来更刚更安全；此时 verdict 是 `check`、零可信区域、`meshIndependence: drifting`——细化，或只引积分。
- **`excludeFromReport` 去掉支撑/载荷 patch**（夹块不是刀口），`method.excludedCells` 报被排除的单元数。截面切在远离支撑处：切过支撑会吞掉反力，弯矩算错（实测 22.1 vs 62.8 N·mm）；切在中跨，用 `M = F·L` 对。
- **交付看 `delivery`，不看 `verdict`。** 缺失的数不是通过；`attention` 里的几何可疑点是**探测**（去哪看），不是交付证据。
- **永不沉默**：一个区域都认证不了时，仍返回 `geometry-suspects` 层（来自几何扫描的凹角），标明是几何、不是应力。

## 重力热点扫描（`cad_simulate` action `hotspots`，2026-11-25）

对已存版本做六个 ±轴 1g 方向的线弹性求解，再把重复出现的峰值聚类。**这是探测，不是判定**：返回里没有 verdict / delivery 字段，“去哪看”不等于“够不够强”。

- 1g 够用：线弹性场对载荷幅值线性，热点**位置**不随幅值移动；高 g 只放大数字。
- 默认 `dxMm` 较粗（包围盒最薄跨度 / 8，夹在 0.8–2.0 mm）；薄特征（0.8 mm 轮缘、D 形边）要显式细化。
- 不建模接触 / Hertz、预紧、疲劳 / 蠕变、层方向失效；重力是**体力**，纯扭矩路径要显式 service load + `stress`。
- 用它挑坐标，再跑 `cad_simulate` action `stress` 并声明工况，才谈判定。

## 都不能回答的

- 驱动/输出扭矩、功率、寿命（应力只给反力与截面力，不是安全系数）；
- 流固耦合、气动、柔性体；
- 认证级精度、安全系数；
- “用哪种工艺/材料更好”（那是业务决定，不是几何事实）。
