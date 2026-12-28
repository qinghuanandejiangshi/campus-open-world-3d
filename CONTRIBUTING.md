# 参与贡献指南 · Contributing Guide

感谢你关注并愿意参与 **校园风云（Campus Open World 3D）** 的开源共建！无论你是前端图形工程师、3D 建模师、物理/动画开发者，还是热衷设计校园彩蛋与支线剧情的创作者，都非常欢迎你的加入。

---

## 协作流程规范

1. **先建 Issue 再开工**：新增功能、扩建建筑或修复较复杂 Bug 前，请先在 Issues 中检索是否已有同类讨论或进行中的 PR，避免重复劳动。
2. **严格遵守 1 PR = 1 Issue**：每个 Pull Request 仅解决一个独立问题或交付一个独立功能，请为每个任务从最新 `main` 切出独立分支（如 `feat/add-stadium`、`fix/bike-physics`）。
3. **提交前必跑检查**：
   ```bash
   npm run check
   npm run build
   ```
   确保 TypeScript 零报错、Vite 构建通过、浏览器控制台无新增报错。

---

## 常见贡献方向

### 1. 扩建校园建筑与地标
- 建筑定位与地形采样参考 `src/world/LibraryDistrictData.ts`、`src/world/BoundedEnclaveStage.ts` 与 `src/world/CampusLandmarkBuildings.ts`。
- 静态建筑模型请放入 `public/spatial-assets/buildings/<building-id>/model.glb` 并在 `public/spatial-assets/registry.json` 注册。
- 新增可进入或实心建筑请同步注册对应的物理碰撞体（`BoxColliderSpec` 或网格碰撞体），避免穿墙或卡死。

### 2. 新增载具、道具与装饰小品
- 载具逻辑位于 `src/world/CampusVehicleManager.ts`，请确保落地基准点准确（避免车轮悬空或陷地）。
- 道具与小品请尽量合批材质或开启实例化（`InstancedMesh`），严控 DrawCall。

### 3. 新增支线玩法、彩蛋与主线剧情
- 剧情与任务状态位于 `src/world/CampusStoryQuestManager.ts` 与 `src/world/CampusGameplayManager.ts`。
- 收藏徽章与定时事件位于 `src/world/CampusCollectiblesManager.ts`。

### 4. 性能与多端体验优化
- 移动端与核显设备非常敏感：请遵循 `流畅 / 均衡 / 高清 / 极高` 四档分级策略，新特效默认按画质档位降级或关闭。

---

## 3D 资产性能红线（重要）

为了保证普通笔记本与手机浏览器也能流畅 60 FPS，提交至 `public/spatial-assets/` 的 `.glb` 模型需满足：

| 资产类型 | 建议单文件体积（压缩后） | 建议材质槽（DrawCall） | 建议三角面数 |
|---|---|---|---|
| 角色模型（带骨骼） | `<= 350 KB` | `<= 4`（推荐 3 槽合批） | `8k ~ 14k` |
| 载具模型 | `<= 450 KB` | `<= 6` | `6k ~ 15k` |
| 单体建筑模型 | `<= 900 KB` | `<= 8` | `5k ~ 25k` |
| 道具/植被小品 | `<= 150 KB` | `<= 3` | `500 ~ 4k` |

- 推荐使用 `EXT_meshopt_compression` + WebP 贴图压缩，可使用仓库内置的 `scripts/optimize_assets.mjs` 进行安全批量优化与骨骼完整性检查。
- **请勿向仓库提交原始 `.blend` / `.fbx` / `.vrm` 工程源文件**，以免导致 Git 仓库体积膨胀。

---

## 安全与隐私红线

请勿在任何提交中包含：
- 真实服务器 IP、SSH 凭据、API Key、后台管理口令或签名密钥；
- 生产环境数据库文件（`*.db`、`*.sqlite`、`*-data.json`）或真实玩家个人信息；
- 任何未经授权的第三方付费版权素材。

---

## 代码风格建议

- TypeScript 保持清晰类型定义，避免滥用 `any`。
- 每帧运行的 `update(dt)` 热路径中禁止 `new THREE.Vector3()` / `new THREE.Matrix4()` 等高频临时对象分配，请复用类成员临时变量以减少 GC 卡顿。
- 注释优先使用简洁明了的简体中文，便于社区同学阅读与协作。
