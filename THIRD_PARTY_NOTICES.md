# 第三方素材与开源依赖许可声明 · Third-Party Notices

本项目（**校园风云 · Campus Open World 3D**）的原创程序代码与自研脚本采用 **[MIT License](LICENSE)** 开源；项目内包含的部分运行时 3D 模型、PBR 贴图、环境光照贴图（HDRI）与开源依赖库归各自原作者所有，具体归属与使用约定如下：

---

## 1. 开源代码库与引擎依赖

| 组件 | 协议 | 用途 |
|---|---|---|
| [Three.js](https://threejs.org/) (`three`) | MIT License | WebGL 3D 渲染引擎与后处理管线 |
| [Rapier3D](https://rapier.rs/) (`@dimforge/rapier3d-compat`) | Apache-2.0 License | WASM 3D 物理碰撞与角色控制器 |
| [ws](https://github.com/websockets/ws) | MIT License | Node.js 开源精简 WebSocket 联机中继 |
| [Vite](https://vitejs.dev/) & TypeScript | MIT / Apache-2.0 | 前端开发服务器与打包构建工具 |

---

## 2. 3D 纹理、环境贴图与建筑/载具/道具资产

| 资产目录 | 来源与性质 | 使用说明 |
|---|---|---|
| `public/assets/hdri/`、`public/assets/textures/` | [Poly Haven](https://polyhaven.com/)（CC0 1.0 Public Domain）及本项目程序化 Canvas 生成贴图 | CC0 贴图可自由学习、修改与再分发；校徽贴图为本项目原创几何图形 |
| `public/spatial-assets/buildings/`、`public/spatial-assets/zones/` | 本项目基于 Blender 与 Three.js 程序化建模构建的虚构校园建筑 | 遵循本项目 MIT 协议 |
| `public/spatial-assets/vehicles/`、`public/spatial-assets/props/`、`public/spatial-assets/vegetation/` | 本项目 Blender 程序化建模 + Poly Haven (CC0) / Sketchfab 公开免费模型（经减面与 Meshopt/WebP 优化） | 原始作者保留各自模型版权；如基于 CC-BY 模型进行二次分发，请保留原作者署名并遵守原许可条款 |

---

## 3. 二次元角色模型资产（特别说明）

| 资产目录 | 来源与性质 | 使用说明 |
|---|---|---|
| `public/spatial-assets/characters/` | 源自 VRoid 社区公开分享模型（经 67 骨动作重定向、材质图集合批与 Meshopt 轻量化处理）及配套基础骨骼动画 | **版权归原模型创作者所有**；本仓库仅用于开源技术演示、渲染管线研究与非商业社区交流。如需商业用途，请务必自行替换角色模型或联系原作者获取商业授权。 |

---

## 4. 版权沟通与快速响应

我们高度尊重所有开源作者与 3D 创作者的劳动成果。如果你是上述某项公开资产的版权方，认为某项素材的署名方式不完整或希望从本仓库移除，请通过 **[GitHub Issues](../../issues)** 告知具体文件路径与诉求，我们将在核实后第一时间补充署名或予以移除替换。
