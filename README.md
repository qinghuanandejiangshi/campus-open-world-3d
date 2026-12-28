<div align="center">

<img src="public/assets/boot-hero.webp" alt="校园风云 Campus Open World 3D 主视觉" width="100%" style="border-radius:14px;" />

# 校园风云 · Campus Open World 3D

**基于 Three.js + Rapier3D (WASM) + TypeScript + WebSocket 打造的轻盈清新 3D 青春校园开放世界与多人同屏联机沙盒**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Three.js](https://img.shields.io/badge/Three.js-0.172-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Rapier3D](https://img.shields.io/badge/Physics-Rapier3D%20WASM-FF6B35)](https://rapier.rs/)
[![Vite](https://img.shields.io/badge/Vite-6.x-646CFF?logo=vite&logoColor=white)](vite.config.ts)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E.svg)](LICENSE)

[快速开始](#-快速开始3-分钟跑起来) · [实机截图](#-实机画面展示) · [核心玩法](#-核心特性与玩法) · [目录架构](#-项目目录结构) · [参与协作](#-参与开源协作) · [素材声明](THIRD_PARTY_NOTICES.md)

</div>

---

## 📸 实机画面展示

> 以下均为浏览器 WebGL 实机渲染截图（`极高` 画质档位，60 FPS 流畅运行）：

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/01-plaza-library.jpg" alt="图书馆正门广场与玻璃幕墙" width="100%" />
      <br />
      <sub><b>图书馆正门大广场</b> · 通透玻璃幕墙、花岗岩广场与飘落樱花瓣</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/02-east-lake-bridge.jpg" alt="东湖红栏杆桥与药学院" width="100%" />
      <br />
      <sub><b>东湖红栏杆桥与红砖学院</b> · 跨湖步桥、探索金徽章与湖景水岸</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/03-campus-vehicles.jpg" alt="校园主干道与载具驾驶" width="100%" />
      <br />
      <sub><b>自由载具与校园大道</b> · 写实跑车/校巴/单车/小电驴一键驾驶</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/04-anime-cast.jpg" alt="全校二次元角色阵容" width="100%" />
      <br />
      <sub><b>全校二次元角色体系</b> · 男女双主角 + 师生/教授/保卫处/特警（3 材质轻量化合批）</sub>
    </td>
  </tr>
</table>

---

## ✨ 核心特性与玩法

| 模块 | 亮点说明 |
|---|---|
| **🏛️ 立体开放校园地图** | 涵盖可步入多层图书馆、三山教学楼（64 卦中庭 + 贯通楼梯 + 教室）、电气/计算机/机械/药学/物电/材料学院、讲堂群连廊、东湖红栏杆桥、湖心亭与后山石阶步道。 |
| **🚗 真实 3D 物理与载具** | 基于 Rapier3D WASM 物理引擎，支持共享单车、小电驴、校园轿车、SUV、新能源校巴、便携滑翔翼、黄金超跑与重装坦克；支持多人搭顺风车、载具碰撞物理与喇叭互动。 |
| **🎭 二次元角色与 67 骨动画** | 男女双主角自由切换，全校 NPC 与主角统一 67 骨骨骼动作系统，全角色压缩至 **3 材质槽 / ~200 KB（Gzip）**，兼顾高颜值与低 DrawCall。 |
| **🎯 主支线玩法与探索激励** | 8 章校园主线剧情、外卖/顺风车支线、全校 10 枚隐藏探索金徽章、每小时整点黄金空投、保卫处 0~3 星通缉追逐与补给餐车装备系统。 |
| **⚡ 四档画质与双端适配** | 内置 `流畅 / 均衡 / 高清 / 极高` 四档分级渲染、相机视锥裁剪与分级贴图加载；同时适配 PC 键鼠与手机端横屏触控操作。 |
| **🌐 零配置多人同屏联机** | 内置纯内存无状态 WebSocket 中继服务（20Hz 状态合批 + 185m AOI 视野裁剪），支持同屏漫游、公屏聊天、多人同乘、武器特效与通缉悬赏播报。 |

---

## 🚀 快速开始（3 分钟跑起来）

### 环境准备

- **Node.js** `>= 18`（推荐 `20 LTS`）
- **npm** `>= 9`

### 第一步：克隆仓库并安装依赖

```bash
git clone https://github.com/qinghuanandejiangshi/campus-open-world-3d.git
cd campus-open-world-3d
npm install
```

### 第二步：启动本地单机开发（零后端即可畅玩）

```bash
npm run dev
```

打开浏览器访问 `http://127.0.0.1:5173`，输入昵称即可进入校园自由探索（探索进度自动保存在本地浏览器 `localStorage`）。

### 第三步：开启本地多人联机（可选）

新开一个终端，启动仓库自带的**开源精简联机中继服务**（默认监听 `127.0.0.1:18081`）：

```bash
npm run server
```

然后同时打开**两个浏览器标签页**访问 `http://127.0.0.1:5173`，就能实时看到彼此移动、公屏聊天、一起开车搭顺风车！

> **自定义联机地址（可选）**：复制 [`.env.example`](.env.example) 为 `.env.local`，按需修改：
> - `VITE_WS_URL`：前端连接的自定义 WebSocket 地址（留空时本地自动连接 `ws://127.0.0.1:18081/ws`，部署后默认连接同源 `/ws`）
> - `HOST` / `PORT` / `MAX_PLAYERS`：联机中继服务的监听地址、端口与房间人数上限

### 常用开发命令

```bash
npm run check    # TypeScript 类型检查 + 联机服务端语法校验
npm run build    # 生产环境构建打包（输出至 dist/）
npm run preview  # 本地预览生产构建产物
```

---

## 🎮 常用操作键位（PC 端）

| 按键 | 功能说明 |
|---|---|
| `W / A / S / D` | 步行移动 / 驾驶载具转向与加减速 |
| `Shift` | 疾跑 / 载具氮气加速 |
| `Space` | 跳跃 / 高空展开滑翔翼 / 载具手刹 |
| `鼠标拖动 / 滚轮` | 360° 自由旋转视角 / 缩放视距 |
| `F` | 上下附近载具 / 搭乘其他玩家顺风车 |
| `E` | 场景交互（NPC 对话、进出大厅、教室就座、能量补给站） |
| `鼠标左键` | 近战挥击 / 发射水枪或火箭筒 |
| `K` / `H` | 互动动作 / 载具鸣笛 |
| `Enter` | 聚焦校园公屏聊天框 |

> 手机端打开会自动切换为横屏双摇杆与精简触控按钮布局。

---

## 🧩 项目目录结构

```text
campus-open-world-3d/
├── index.html                  # 页面入口、移动端横屏适配与加载首屏
├── vite.config.ts              # Vite 构建分包与本地 /ws 开发代理配置
├── public/
│   ├── assets/                 # HDRI 环境光照、PBR 地形/道路贴图与原创校徽
│   ├── data/                   # 校园路网与区域边界配置
│   └── spatial-assets/         # 经 Meshopt + WebP 压缩的 3D 建筑、载具、角色、道具与植被
├── server/
│   ├── multiplayer-server.mjs  # 纯内存无状态开源 WebSocket 联机中继（无后台、无数据库）
│   └── package.json
├── scripts/
│   └── optimize_assets.mjs     # GLB 批量 Meshopt + WebP 压缩与骨骼完整性校验工具
├── docs/screenshots/           # README 实机展示截图
└── src/
    ├── main.ts                 # 主渲染循环、输入分发、画质自适应与场景组装
    ├── assets-system/          # 模块化 3D 资产注册表与加载工作室
    ├── physics/                # Rapier3D WASM 物理世界与角色碰撞器
    ├── player/                 # 角色控制、67 骨动作系统与防穿墙第三人称相机
    ├── ui/                     # 毛玻璃 HUD、背包/菜单面板与移动端触控组件
    ├── styles/                 # 样式系统与响应式布局
    └── world/                  # 地形路网、地标建筑群、NPC、载具、主线剧情、武器、音效与联机同步
```

### 核心模块速查（给贡献者）

- **想加新建筑 / 优化校园地形**：看 `src/world/BoundedEnclaveStage.ts`、`src/world/CampusLandmarkBuildings.ts`、`src/world/LibraryDistrictData.ts`
- **想加新载具 / 调驾驶手感**：看 `src/world/CampusVehicleManager.ts`
- **想加新剧情 / 支线 / 彩蛋徽章**：看 `src/world/CampusStoryQuestManager.ts`、`src/world/CampusGameplayManager.ts`、`src/world/CampusCollectiblesManager.ts`
- **想优化帧率 / 渲染光影**：看 `src/world/VisualPolish.ts`、`src/world/CampusUltraShaders.ts`、`src/world/CampusNpcManager.ts`
- **想拓展联机互动玩法**：看 `src/world/MultiplayerManager.ts` 与 `server/multiplayer-server.mjs`

---

## ⚙️ 四档画质分级策略

| 画质档位 | 适用设备 | 渲染与性能策略 |
|---|---|---|
| **流畅 (`low`)** | 手机浏览器 / 核显轻薄本 | 精简阴影与粒子、512px 轻量化贴图、积极视锥裁剪，保障 60 FPS |
| **均衡 (`medium`)** | 主流笔记本 / 桌面集显 | 标准阴影与动态光照、完整校园 NPC 与载具生态 |
| **高清 (`high`)** | 独显 PC / Apple Silicon | 高清实时阴影、近距角色投射阴影、全精度 PBR 贴图 |
| **极高 (`ultra`)** | 高性能独显 / 旗舰设备 | 完整后期光影、飘落花瓣氛围、远距精细细节与高刷新阴影 |

---

## 🤝 参与开源协作

非常欢迎各位同学、WebGL / Three.js 开发者与 3D 建模爱好者一起把这个开放校园世界做得更丰富！

- 📖 开发规范、3D 资产面数/DrawCall 红线与提交流程请先阅读 **[CONTRIBUTING.md](CONTRIBUTING.md)**。
- 🐛 发现穿模、掉帧或联机问题？欢迎提交 **[Bug 反馈 Issue](../../issues/new?template=bug_report.md)**。
- 💡 有新建筑、新载具或新支线点子？欢迎提交 **[共建提案 Issue](../../issues/new?template=feature_request.md)**。
- 💬 社区问题反馈与讨论交流 Q 群：**`664057505`**

---

## 📜 开源范围、协议与素材声明

- **开源范围说明**：本仓库为面向社区协作的公开版本，包含完整 3D 前端引擎、优化后的公开运行时资产与无状态内存联机中继服务；不包含任何运营管理后台、账号密码数据库、玩家审计日志或生产部署凭据。
- **代码许可**：本项目原创代码基于 **[MIT License](LICENSE)** 开源。
- **第三方素材声明**：项目内部分 3D 模型、纹理与角色素材源自开源/社区创作者，详细来源、许可与版权响应方式请务必阅读 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。
