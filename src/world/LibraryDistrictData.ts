import { withAssetVer } from './VisualPolish';

export type Point2D = [number, number];

export interface RawLibraryDistrict {
  meta: {
    name: string;
    originLat: number;
    originLon: number;
    libraryAzimuthRad: number;
    buildingCount: number;
    libraryPartsCount: number;
    roadCount: number;
  };
  dem: {
    extent: number;
    res: number;
    baseElevationMeters: number;
    heights: number[];
  };
  libraryParts: {
    id: string;
    role: string;
    name: string;
    height: number;
    baseY: number;
    center: Point2D;
    footprint: Point2D[];
  }[];
  buildings: {
    id: string;
    name: string;
    height: number;
    groundY: number;
    center: Point2D;
    bbox: { minX: number; maxX: number; minZ: number; maxZ: number };
    footprint: Point2D[];
  }[];
  roads: {
    id: string;
    name: string;
    kind: 'arterial' | 'campus' | 'footway';
    width: number;
    points: Point2D[];
  }[];
  areas: {
    id: string;
    name: string;
    kind: string;
    center: Point2D;
    footprint: Point2D[];
  }[];
  waters: {
    id: string;
    name: string;
    center: Point2D;
    footprint: Point2D[];
  }[];
  pois: {
    id: string;
    name: string;
    kind: string;
    pos: Point2D;
    y: number;
  }[];
}

export interface AlignedWater {
  id: string;
  name: string;
  center: Point2D;
  footprint: Point2D[];
}

export interface AlignedRoad {
  id: string;
  name: string;
  kind: 'arterial' | 'campus' | 'footway';
  width: number;
  points: Point2D[];
}

export interface AlignedBuilding {
  id: string;
  name: string;
  height: number;
  groundY: number;
  center: Point2D;
  footprint: Point2D[];
}

export interface AlignedPoi {
  id: string;
  name: string;
  kind: string;
  pos: Point2D;
}

export interface AlignedArea {
  id: string;
  name: string;
  kind: string;
  center: Point2D;
  footprint: Point2D[];
}

export interface BridgeSpec {
  id: string;
  name: string;
  style: 'red_flat' | 'stepping_stone' | 'timber_boardwalk' | 'pontoon';
  westEnd: Point2D;
  eastEnd: Point2D;
  westY: number;
  eastY: number;
  archLift: number;
  dirX: number;
  dirZ: number;
  length: number;
  width: number;
  deckY: number;
  rampLen: number;
}

export interface AlignedDistrictData {
  waterY: number;
  southWaterY: number;
  azimuthRad: number;
  shiftX: number;
  shiftZ: number;
  bridge: BridgeSpec;
  bridges: BridgeSpec[];
  libraryFootprint: Point2D[];
  waters: AlignedWater[];
  roads: AlignedRoad[];
  buildings: AlignedBuilding[];
  pois: AlignedPoi[];
  areas: AlignedArea[];
  osmToWorld: (x: number, z: number) => Point2D;
  worldToOsm: (wx: number, wz: number) => Point2D;
  sampleGroundHeight: (wx: number, wz: number) => number;
  sampleBridgeHeight: (wx: number, wz: number) => number | null;
  sampleDriveSurfaceHeight: (wx: number, wz: number) => number;
  getWaterYForLake: (lakeId: string) => number;
  sampleWaterYAt: (wx: number, wz: number) => number;
  isBlockedByWater: (wx: number, wz: number, margin?: number) => boolean;
  isPointInBuilding: (wx: number, wz: number, margin?: number) => boolean;
}

// 统一坐标系对齐参数：将 OSM 真北米制（图书馆正门朝南偏西 11.75°）拉直并重合至 jsu-library GLB ([0, 0, -6], rotY=0)
export const LIBRARY_SHIFT_X = -4.82;
export const LIBRARY_SHIFT_Z = 6.11;
export const WATER_Y = -4.45;
/** 泓江西路以南东西双湖与南校区东西水系实景水面高程（与北侧东湖经泓江西路堰坝自然分级跌落） */
export const SOUTH_WATER_Y = -7.05;
export const SOUTH_LAKE_IDS = new Set([
  '146126316',
  '146126320',
  '1486114144_w',
  '1486114144_e',
]);

// 东湖跨湖桥梁真实 OSM Road IDs（均单独建实心微拱桥，不贴湖底渲染）
export const EAST_BRIDGE_ROAD_ID = '1484074462';
export const BRIDGE_ROAD_IDS = new Set(['1484074462', '1484074487']);

// 参与地形雕刻与渲染的 5 个近景真实湖体/水系（东湖全段+南大弯、西南湖、东南大湖、南校区东西景观河西段与东段）
export const NEAR_WATER_IDS = new Set([
  '327916197',
  '146126316',
  '146126320',
  '1486114144_w',
  '1486114144_e',
]);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 射线法判断点 (x, z) 是否位于多边形内部 */
export function pointInPolygon(x: number, z: number, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 计算点 (x, z) 到线段 (ax, az)-(bx, bz) 的最短距离 */
export function distToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-9) return Math.hypot(x - ax, z - az);
  const t = clamp(((x - ax) * abx + (z - az) * abz) / lenSq, 0, 1);
  return Math.hypot(x - (ax + t * abx), z - (az + t * abz));
}

/** 计算点 (x, z) 到多边形所有边线的最短距离 */
export function distToPolygonEdges(x: number, z: number, poly: Point2D[]): number {
  let best = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const d = distToSegment(x, z, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

/** 计算两条 2D 线段的最小距离（相交时返回 0） */
export function segmentsIntersect(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function segmentToSegmentDist(a: Point2D, b: Point2D, c: Point2D, d: Point2D): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(
    distToSegment(a[0], a[1], c[0], c[1], d[0], d[1]),
    distToSegment(b[0], b[1], c[0], c[1], d[0], d[1]),
    distToSegment(c[0], c[1], a[0], a[1], b[0], b[1]),
    distToSegment(d[0], d[1], a[0], a[1], b[0], b[1])
  );
}

/** 计算点到轴对齐矩形外部的最短欧氏距离（矩形内部为 0） */
function distOutsideRect(
  x: number,
  z: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): number {
  const dx = Math.max(minX - x, 0, x - maxX);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  return Math.hypot(dx, dz);
}

/** 闭合多边形 Chaikin 圆角平滑（将生硬折线湖岸转化为真实江南自然弯曲湖岸） */
function chaikinSmoothClosed(poly: Point2D[], passes = 1, minEdgeLen = 3.2): Point2D[] {
  let pts = poly;
  for (let p = 0; p < passes; p++) {
    const out: Point2D[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < minEdgeLen) {
        out.push([a[0], a[1]]);
      } else {
        out.push(
          [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
          [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]
        );
      }
    }
    pts = out;
  }
  return pts;
}

/** 实景卫星图校准：将偏窄/生硬的 OSM 湖体多边形还原至真实卫星比例与自然弯岸，并接入南校区东西景观河 */
function refineRealCampusWaters(rawWaters: AlignedWater[]): AlignedWater[] {
  const result: AlignedWater[] = [];
  for (const w of rawWaters) {
    if (w.id === '327916197') {
      // 1) 东湖：保留真实北部荷花池与弯道，将实景偏窄的中段河道拓宽至 25~30m（西岸 ~82m、东岸 ~110m），
      //    并完整恢复图书馆东南侧紧邻东侧车道的大弯湖湾（X∈[47,138], Z∈[54,110]，与百度 10m 卫星图 1:1 一致！）
      const refinedEastLake: Point2D[] = [];
      const orig = w.footprint;
      // 保留北段与西岸北半部 (orig[3..74]: 从 (87.3,-56.2) 绕北端荷花池至东岸 (80.3,-82.8))
      for (let i = 3; i <= 75 && i < orig.length; i++) {
        let [px, pz] = orig[i];
        // 微拓北中段水道东岸，让湖面更舒展
        if (i >= 73 && pz > -95) px = Math.max(px, 102.0);
        refinedEastLake.push([px, pz]);
      }
      // 东岸中段（药学院西侧，留足西前广场空间 X<=112）平滑展开至东南湖湾东岸
      refinedEastLake.push(
        [107.5, -52.0],
        [109.0, -34.0],
        [109.5, -14.0],
        [111.5, 4.0],
        [118.5, 22.0],
        [127.0, 37.0],
        [134.0, 47.0],
        [137.5, 58.0],
        [137.5, 68.0],
        [133.0, 77.5],
        [124.5, 86.0],
        [112.0, 94.0],
        [94.0, 101.0],
        [75.0, 106.5],
        [56.0, 109.5],
        // 图书馆南广场东侧宽阔西南弯岸（紧贴东侧车行道外侧草坡，恢复完整饱满大湖湾！）
        [48.2, 105.0],
        [46.8, 93.0],
        [47.8, 80.5],
        [52.5, 70.5],
        [62.0, 62.8],
        [73.5, 56.8],
        [81.5, 48.0],
        [84.0, 34.0],
        [83.8, 14.0],
        [83.5, -4.0],
        [84.0, -24.0],
        [85.2, -43.0]
      );
      result.push({
        ...w,
        name: '东湖',
        footprint: chaikinSmoothClosed(refinedEastLake, 1, 5.0),
      });
    } else if (w.id === '146126320') {
      // 2) 东南湖：1:1 对齐百度 10m 卫星图大梨形湖体（西贴礼仪大道东岸 X≈52，北至泓江西路南岸 Z≈130，东绕医学院西北弯至 X≈149）
      const sePoly: Point2D[] = [
        [56.5, 244.0],
        [76.0, 243.5],
        [84.5, 232.0],
        [87.5, 212.0],
        [91.0, 193.0],
        [104.0, 181.5],
        [128.0, 177.5],
        [144.0, 173.5],
        [149.5, 163.0],
        [146.0, 150.5],
        [126.0, 136.5],
        [98.0, 130.5],
        [71.0, 134.5],
        [57.5, 147.0],
        [53.0, 167.0],
        [52.5, 192.0],
        [52.0, 222.0],
      ];
      result.push({
        ...w,
        name: '东南湖',
        footprint: chaikinSmoothClosed(sePoly, 2, 4.0),
      });
    } else if (w.id === '146126316') {
      // 3) 西南湖：将偏窄 18m OSM 细沟拓宽至实景约 33m×116m 丰满湖泊（东贴中轴大道西岸 X≈-4，西留电气/计算机院绿坡 X≈-39）
      const swPoly: Point2D[] = [
        [-38.5, 141.0],
        [-29.0, 132.5],
        [-13.0, 131.5],
        [-5.5, 137.0],
        [-4.5, 162.0],
        [-3.5, 194.0],
        [-2.5, 228.0],
        [-5.5, 246.5],
        [-17.0, 248.5],
        [-31.5, 243.0],
        [-38.0, 228.0],
        [-36.5, 204.0],
        [-39.5, 180.0],
        [-38.0, 158.0],
      ];
      result.push({
        ...w,
        name: '西南湖',
        footprint: chaikinSmoothClosed(swPoly, 2, 4.0),
      });
    } else if (w.id === '1486114144') {
      // 4) 补全缺失的南校区东西向主景观河（1486114144，穿过计算机院南侧→中轴双桥涵洞→医学院南侧→三山楼南湾！）
      //    在礼仪中轴双车道与世纪鼎环岛处 (X∈[1.5, 53.0]) 拆分为西段与东段，由拱券石桥涵洞精准连通，绝不淹没世纪鼎与主干道！
      const westArm: Point2D[] = [
        [-305.0, 297.5],
        [-195.0, 294.5],
        [-95.0, 291.5],
        [-36.0, 290.0],
        [1.5, 289.2],
        [1.5, 300.6],
        [-38.0, 301.8],
        [-68.0, 307.8],
        [-102.0, 307.5],
        [-142.0, 305.2],
        [-190.0, 311.5],
        [-305.0, 314.0],
      ];
      const eastArm: Point2D[] = [
        [53.0, 287.2],
        [135.0, 284.0],
        [225.0, 282.8],
        [290.0, 280.6],
        [388.0, 275.4],
        [440.0, 270.0],
        [446.0, 281.5],
        [456.0, 289.0],
        [476.0, 292.0],
        [504.0, 298.0],
        [540.0, 282.0],
        [564.0, 277.0],
        [602.0, 281.0],
        [645.0, 267.0],
        [645.0, 296.0],
        [612.0, 303.0],
        [572.0, 299.0],
        [551.0, 314.0],
        [534.0, 329.0],
        [504.0, 326.5],
        [478.0, 338.0],
        [464.0, 341.0],
        [464.0, 328.0],
        [471.5, 317.0],
        [466.0, 307.0],
        [444.0, 301.5],
        [426.0, 290.0],
        [411.0, 282.0],
        [388.0, 283.5],
        [290.0, 289.2],
        [225.0, 293.5],
        [135.0, 296.8],
        [53.0, 299.2],
      ];
      result.push(
        {
          id: '1486114144_w',
          name: '南校区景观河（西段）',
          center: [-140, 302],
          footprint: chaikinSmoothClosed(westArm, 1, 6.0),
        },
        {
          id: '1486114144_e',
          name: '南校区景观河（东段）',
          center: [280, 288],
          footprint: chaikinSmoothClosed(eastArm, 1, 6.0),
        }
      );
    } else {
      result.push(w);
    }
  }
  return result;
}
/** 加载并对齐青春校园图书馆核心区真实地图数据 */
export async function loadAlignedLibraryDistrict(): Promise<AlignedDistrictData> {
  const resp = await fetch(withAssetVer('/data/library_district.json'));
  if (!resp.ok) {
    throw new Error(`加载真实地图数据失败: ${resp.status}`);
  }
  const raw: RawLibraryDistrict = await resp.json();

  const a = raw.meta.libraryAzimuthRad;
  const ca = Math.cos(a);
  const sa = Math.sin(a);

  const osmToWorld = (x: number, z: number): Point2D => [
    x * ca + z * sa + LIBRARY_SHIFT_X,
    -x * sa + z * ca + LIBRARY_SHIFT_Z,
  ];

  const worldToOsm = (wx: number, wz: number): Point2D => {
    const ux = wx - LIBRARY_SHIFT_X;
    const uz = wz - LIBRARY_SHIFT_Z;
    return [ux * ca - uz * sa, ux * sa + uz * ca];
  };

  const mainLib = raw.libraryParts.find((p) => p.role === 'main') ?? raw.libraryParts[0];
  const libraryFootprint = mainLib ? mainLib.footprint.map(([x, z]) => osmToWorld(x, z)) : [];

  const alignedRawWaters: AlignedWater[] = raw.waters.map((w) => ({
    id: w.id,
    name: w.name,
    center: osmToWorld(w.center[0], w.center[1]),
    footprint: w.footprint.map(([x, z]) => osmToWorld(x, z)),
  }));
  const waters: AlignedWater[] = refineRealCampusWaters(alignedRawWaters);

  const mainCampusRoadNames = new Set(['泓江西路', '钟灵路', '玉带路', '学苑路']);
  const roads: AlignedRoad[] = raw.roads.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    width:
      r.kind === 'arterial'
        ? 15.0
        : r.kind === 'footway'
          ? 4.4
          : mainCampusRoadNames.has(r.name)
            ? 11.6
            : 9.8,
    points: r.points.map(([x, z]) => osmToWorld(x, z)),
  }));

  // 1:1 还原百度卫星与矢量地图中的图书馆正门前真实路网（彻底删除旧版切穿东湖的错误断头延伸路！）：
  //  1) 东侧环馆路 1484074464 止于图书馆东南角 [73.5, 34.0]，顺滑转入馆前弧形车行道；
  //  2) 馆前弧形车行道沿 Z≈50.5 横贯上广场南缘，西端经典 S 弯平滑汇入西侧环馆路 [-73.2, 55.2]；
  //  3) 下广场东西两条平行南北车行道夹持正中微下坡花岗岩广场，精准对接南中轴大道西/东双车道！
  const eastRing = roads.find((r) => r.id === '1484074464');
  if (eastRing && eastRing.points.length > 0) {
    eastRing.points.push([73.5, 34.0]);
  }
  // 东湖中段拓宽后，将红栏杆桥西侧引道 1484074463 顺直对齐西桥台 [82.5, -5.0]（与桥轴线共线汇入且及早避开东环馆路路肩，杜绝错位悬空！）
  const bridgeWestFoot = roads.find((r) => r.id === '1484074463');
  if (bridgeWestFoot) {
    bridgeWestFoot.points = [
      [82.5, -5.0],
      [79.8, -4.25],
      [80.2, 0.8],
      [77.6, 5.4],
      [72.4, 7.3],
    ];
  }
  // 荷花池汀步石板桥东端延伸至干爽岸台 [76.0, -113.5]，裁剪东岸引道 1484074492 落水前段，彻底消除 2.6m 陡崖落差！
  const bridgeNeEastFoot = roads.find((r) => r.id === '1484074492');
  if (bridgeNeEastFoot && bridgeNeEastFoot.points.length >= 3) {
    bridgeNeEastFoot.points = [[76.0, -113.5], ...bridgeNeEastFoot.points.slice(2)];
  }
  // 东湖东岸步道 1484074484 末段曾探入拓宽后的东湖 [109.6, -13]，顺滑回退对齐红栏杆桥东桥台 [111.5, -13.0]
  const eastShoreFoot = roads.find((r) => r.id === '1484074484');
  if (eastShoreFoot && eastShoreFoot.points.length >= 2) {
    const last = eastShoreFoot.points[eastShoreFoot.points.length - 1];
    if (Math.hypot(last[0] - 109.6, last[1] + 13.0) < 4.0) {
      eastShoreFoot.points[eastShoreFoot.points.length - 1] = [111.5, -13.0];
    }
  }
  // 裁剪 OSM 1484074447 中与中轴礼仪大道东侧花岗岩人行道完全重叠的南北段 (49.1,254.1)→(44.2,131.0)，彻底消除人行道三角面 Z-Fighting！
  const medLoopFoot = roads.find((r) => r.id === '1484074447');
  if (medLoopFoot && medLoopFoot.points.length >= 12) {
    const southLeg = medLoopFoot.points.slice(0, 4); // (112.7, 258.0) -> (50.2, 257.7)
    const eastLoop = medLoopFoot.points.slice(9);    // (47.3, 127.0) -> 东湖岸 -> 医学院南侧
    medLoopFoot.points = eastLoop;
    roads.push({
      id: '1484074447_south',
      name: '医学院西南步道',
      kind: 'footway',
      width: 4.4,
      points: southLeg,
    });
  }
  roads.push(
    {
      id: 'lib_upper_forecourt',
      name: '图书馆前弧形车行道',
      kind: 'campus',
      width: 7.8,
      points: [
        [73.5, 34.0],
        [71.6, 40.2],
        [66.2, 45.6],
        [57.8, 49.0],
        [47.0, 50.3],
        [38.5, 50.5],
        [20.5, 50.5],
        [2.5, 50.5],
        [-26.0, 50.5],
        [-35.5, 51.0],
        [-42.0, 53.4],
        [-48.5, 57.6],
        [-56.5, 58.6],
        [-65.5, 57.2],
        [-73.2, 55.2],
      ],
    },
    {
      id: 'lib_plaza_drive_west',
      name: '图书馆广场西侧车行道',
      kind: 'campus',
      width: 6.8,
      points: [
        [2.5, 50.5],
        [3.0, 74.0],
        [3.7, 98.0],
        [4.3, 123.8],
      ],
    },
    {
      id: 'lib_plaza_drive_east',
      name: '图书馆广场东侧车行道',
      kind: 'campus',
      width: 6.8,
      points: [
        [38.5, 50.5],
        [37.9, 74.0],
        [37.1, 98.0],
        [36.4, 122.8],
      ],
    },
    // 补齐东湖北侧景观桥两端与陆地主路/东岸步道 1484074456 的精准衔接支路
    {
      id: 'east_north_bridge_west_link',
      name: '东湖北桥西侧下湖台阶',
      kind: 'footway',
      width: 4.4,
      points: [[69.6, -50.6], [75.0, -52.8], [80.0, -54.5]],
    },
    {
      id: 'east_north_bridge_east_link',
      name: '东湖北桥东引线',
      kind: 'footway',
      width: 4.4,
      points: [[108.5, -62.5], [112.0, -64.5], [115.5, -66.5]],
    },
    // 实景还原：湖边路退让草坪缓冲带 → 4 条盘山上山小路（联通湖边路、荷花池汀步桥、图书馆后路与主峰学子亭/北峰梅园！）
    {
      id: 'hill_trail_lake_south',
      name: '湖畔南登山小路',
      kind: 'footway',
      width: 3.2,
      points: [
        [35.2, -84.0],
        [18.0, -86.5],
        [2.0, -90.0],
        [-14.0, -94.0],
        [-28.0, -98.0],
        [-48.0, -104.5],
        [-72.0, -112.0],
      ],
    },
    {
      id: 'hill_trail_stepping_axis',
      name: '汀步桥盘山小路',
      kind: 'footway',
      width: 3.2,
      points: [
        [6.1, -117.6],
        [-12.0, -119.5],
        [-32.0, -121.0],
        [-52.0, -118.0],
        [-72.0, -112.0],
      ],
    },
    {
      id: 'hill_trail_lake_north',
      name: '湖畔梅园登山小路',
      kind: 'footway',
      width: 3.2,
      points: [
        [6.0, -147.0],
        [-12.0, -152.0],
        [-30.0, -156.5],
        [-50.0, -162.5],
        [-70.0, -168.0],
        [-90.0, -172.0],
        [-84.0, -144.0],
        [-72.0, -112.0],
      ],
    },
    {
      id: 'hill_trail_lib_rear',
      name: '学子林南口石阶道',
      kind: 'footway',
      width: 3.4,
      points: [
        [-22.0, -58.5],
        [-30.0, -72.0],
        [-44.0, -86.0],
        [-58.0, -100.0],
        [-72.0, -112.0],
      ],
    },
    {
      id: 'hill_trail_west_desc',
      name: '学子林西坡林荫小路',
      kind: 'footway',
      width: 3.0,
      points: [
        [-72.0, -112.0],
        [-102.0, -118.0],
        [-130.0, -124.0],
        [-154.0, -124.0],
      ],
    },
    {
      id: 'hill_nw_ring_road',
      name: '图书馆西北绕山校道',
      kind: 'campus',
      width: 6.4,
      points: [
        [-74.1, -49.0],
        [-114.0, -58.0],
        [-144.0, -82.0],
        [-154.0, -124.0],
        [-148.0, -172.0],
        [-120.0, -208.0],
        [-68.0, -222.0],
        [-23.3, -226.0],
      ],
    },
    // 补齐东南校区真实 OSM 主干道（玉带路东延段 1486114093/1484074453、跨河车行支路、三山楼背面大道）、机械学院周边路网、材料学院浮桥引道与讲堂群后山登山步道！
    {
      id: '1486114093',
      name: '玉带路',
      kind: 'campus',
      width: 11.6,
      points: [
        [389.0, 260.0],
        [445.0, 256.0],
        [514.0, 252.0],
        [557.0, 248.0],
        [642.0, 241.0],
      ],
    },
    {
      id: '1486114100',
      name: '三山南跨河道（北段）',
      kind: 'campus',
      width: 7.6,
      points: [
        [389.0, 260.0],
        [391.2, 270.0],
      ],
    },
    {
      id: '1486114133',
      name: '三山南跨河道（南段）',
      kind: 'campus',
      width: 7.6,
      points: [
        [393.0, 286.2],
        [409.0, 311.0],
        [419.0, 358.0],
        [386.0, 376.0],
        [336.0, 386.0],
      ],
    },
    {
      id: 'sanshan_rear_boulevard',
      name: '三山楼—讲堂群连廊通道',
      kind: 'footway',
      width: 6.2,
      points: [
        [375.0, 195.0],
        [445.0, 181.0],
        [488.0, 172.0],
        [540.0, 159.0],
      ],
    },
    {
      id: 'mech_west_access',
      name: '机械学院西侧联络道',
      kind: 'campus',
      width: 7.0,
      points: [
        [236.5, 134.0],
        [258.0, 132.0],
      ],
    },
    {
      id: 'mech_east_access',
      name: '机械学院东侧联络道',
      kind: 'campus',
      width: 7.0,
      points: [
        [342.0, 132.0],
        [363.0, 135.0],
      ],
    },
    {
      id: 'mech_plaza_west_link',
      name: '机械学院广场西步道',
      kind: 'footway',
      width: 5.0,
      points: [
        [243.5, 168.0],
        [299.0, 163.0],
      ],
    },
    {
      id: 'mech_plaza_east_link',
      name: '机械学院广场东步道',
      kind: 'footway',
      width: 5.0,
      points: [
        [345.0, 162.0],
        [368.5, 160.0],
      ],
    },
    {
      id: 'mech_plaza_south_link',
      name: '机械—材料学院南北步道',
      kind: 'footway',
      width: 5.2,
      points: [
        [322.0, 184.0],
        [322.0, 206.0],
      ],
    },
    {
      id: 'material_pontoon_north',
      name: '材料学院浮桥北引道',
      kind: 'footway',
      width: 4.2,
      points: [
        [326.0, 253.0],
        [326.0, 274.5],
      ],
    },
    {
      id: 'material_pontoon_south',
      name: '玉带河南岸亲水步道',
      kind: 'footway',
      width: 3.8,
      points: [
        [268.0, 294.5],
        [326.0, 291.0],
        [388.0, 286.5],
      ],
    },
    {
      id: 'sanshan_riverfront_arc',
      name: '三山南湾亲水弧道',
      kind: 'footway',
      width: 3.8,
      points: [
        [444.8, 256.4],
        [453.9, 273.7],
        [471.5, 283.3],
        [493.1, 289.4],
        [506.7, 271.1],
        [514.4, 251.6],
      ],
    },
    {
      id: 'sanshan_south_bank_trail',
      name: '三山南岸林荫步道',
      kind: 'footway',
      width: 3.6,
      points: [
        [409.0, 311.0],
        [431.0, 307.0],
        [448.2, 322.6],
        [455.3, 313.2],
      ],
    },
    {
      id: 'lecture_hill_trail',
      name: '讲堂群后山登山步道',
      kind: 'footway',
      width: 3.0,
      points: [
        [452.0, 128.0],
        [444.0, 102.0],
        [435.0, 76.0],
        [424.0, 54.0],
        [406.0, 32.0],
        [386.0, 38.0],
      ],
    }
  );

  const rawBuildings: AlignedBuilding[] = raw.buildings.map((b) => ({
    id: b.id,
    name: b.id === '327766622' ? '计算机学院' : b.id === '327766614' ? '物理与电子工程学院' : b.name,
    height: b.height,
    groundY: b.groundY,
    center: osmToWorld(b.center[0], b.center[1]),
    footprint: b.footprint.map(([x, z]) => osmToWorld(x, z)),
  }));

  // 补齐真实 OSM 关系多边形「讲堂群」(rel 20293313 / way 327766616) 与三山楼西侧「材料科学与工程学院」建筑轮廓（同步接入小地图、大地图与避树/避障！）
  rawBuildings.push(
    {
      id: 'custom_lecture_hall',
      name: '讲堂群',
      height: 17.0,
      groundY: -1.95,
      center: [495.0, 118.0],
      footprint: [
        [506.51, 146.18], [507.17, 149.36], [473.98, 156.35], [465.73, 117.09],
        [484.85, 113.07], [486.39, 120.41], [501.04, 117.33], [499.57, 110.33],
        [493.31, 111.64], [492.08, 105.79], [486.27, 107.01], [480.69, 80.46],
        [487.64, 78.99], [487.31, 77.4], [492.69, 76.27], [492.4, 74.9],
        [503.42, 72.58], [506.31, 86.32], [512.31, 85.06], [514.34, 94.74],
        [507.89, 96.09], [511.6, 113.77], [514.07, 113.25], [516.35, 124.07],
        [514.49, 124.46], [514.7, 128.6], [513.81, 133.95], [511.38, 139.95],
        [508.67, 144.25],
      ],
    },
    {
      id: 'custom_materials_college',
      name: '材料科学与工程学院',
      height: 18.5,
      groundY: -4.85,
      center: [323.5, 235.0],
      footprint: [
        [283.5, 226.0],
        [358.5, 210.8],
        [365.2, 244.0],
        [290.2, 259.2],
      ],
    }
  );

  // 自动消除建筑多边形压占车行道：若某外围 OSM 建筑边线侵占任意机动车道（含路肩安全净距 1.2m），自动沿垂直道路法向整体轻移退让，彻底根治「建筑盖在马路上」！
  const fixedLandmarkIds = new Set([
    '1033752644', '1033752659', '1033752660', '1033752661', '327916194',
    '1033719510', '1033719511', '327766622', '1033752664', '1033752666', '1033752667',
    '327766614', 'custom_lecture_hall', 'custom_materials_college',
  ]);
  const vehicleRoadsForClear = roads.filter((r) => r.kind !== 'footway');
  const buildings: AlignedBuilding[] = rawBuildings.map((b) => {
    if (fixedLandmarkIds.has(b.id) || b.footprint.length < 3) return b;
    let shiftX = 0;
    let shiftZ = 0;
    for (let pass = 0; pass < 3; pass++) {
      let worstPen = 0;
      let pushX = 0;
      let pushZ = 0;
      const curCenterX = b.center[0] + shiftX;
      const curCenterZ = b.center[1] + shiftZ;
      for (const r of vehicleRoadsForClear) {
        const reqClear = r.width * 0.5 + 1.35;
        for (let k = 0; k < r.points.length - 1; k++) {
          const [ax, az] = r.points[k];
          const [bx, bz] = r.points[k + 1];
          const abx = bx - ax;
          const abz = bz - az;
          const lenSq = abx * abx + abz * abz;
          if (lenSq < 1e-4) continue;
          for (const [fx, fz] of b.footprint) {
            const vx = fx + shiftX;
            const vz = fz + shiftZ;
            const t = clamp(((vx - ax) * abx + (vz - az) * abz) / lenSq, 0, 1);
            const cx = ax + t * abx;
            const cz = az + t * abz;
            const d = Math.hypot(vx - cx, vz - cz);
            if (d < reqClear) {
              const pen = reqClear - d;
              if (pen > worstPen) {
                worstPen = pen;
                // 优先朝建筑质心远离道路的一侧推出，确保永远推离道路而不是推穿马路
                const awayX = curCenterX - cx;
                const awayZ = curCenterZ - cz;
                const awayLen = Math.hypot(awayX, awayZ);
                if (awayLen > 0.1) {
                  pushX = awayX / awayLen;
                  pushZ = awayZ / awayLen;
                } else {
                  const segL = Math.sqrt(lenSq);
                  pushX = -abz / segL;
                  pushZ = abx / segL;
                }
              }
            }
          }
        }
      }
      if (worstPen <= 0.05) break;
      const step = Math.min(worstPen + 0.6, 10.0);
      shiftX += pushX * step;
      shiftZ += pushZ * step;
    }
    // 若建筑夹在两条平行道路之间无法单纯平移脱开，则围绕质心微幅内收 0.84× 保证双侧道路 100% 畅通
    let shrink = 1.0;
    const shiftedCenterX = b.center[0] + shiftX;
    const shiftedCenterZ = b.center[1] + shiftZ;
    let stillTouching = false;
    for (const r of vehicleRoadsForClear) {
      const reqClear = r.width * 0.5 + 0.4;
      for (let k = 0; k < r.points.length - 1 && !stillTouching; k++) {
        const [ax, az] = r.points[k], [bx, bz] = r.points[k + 1];
        for (const [fx, fz] of b.footprint) {
          if (distToSegment(fx + shiftX, fz + shiftZ, ax, az, bx, bz) < reqClear) {
            stillTouching = true;
            break;
          }
        }
      }
      if (stillTouching) break;
    }
    if (stillTouching) shrink = 0.82;
    if (Math.abs(shiftX) < 0.05 && Math.abs(shiftZ) < 0.05 && shrink === 1.0) return b;
    return {
      ...b,
      center: [shiftedCenterX, shiftedCenterZ] as Point2D,
      footprint: b.footprint.map(([x, z]) => [
        shiftedCenterX + (x + shiftX - shiftedCenterX) * shrink,
        shiftedCenterZ + (z + shiftZ - shiftedCenterZ) * shrink,
      ] as Point2D),
    };
  });

  const pois: AlignedPoi[] = raw.pois.map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    pos: osmToWorld(p.pos[0], p.pos[1]),
  }));

  const areas: AlignedArea[] = raw.areas.map((ar) => ({
    id: ar.id,
    name: ar.name,
    kind: ar.kind,
    center: osmToWorld(ar.center[0], ar.center[1]),
    footprint: ar.footprint.map(([x, z]) => osmToWorld(x, z)),
  }));

  // 预计算近景 3 个湖泊的包围盒与各自实景水面高度
  const getWaterYForLake = (lakeId: string): number =>
    SOUTH_LAKE_IDS.has(lakeId) ? SOUTH_WATER_Y : WATER_Y;

  const carvedLakes = waters
    .filter((w) => NEAR_WATER_IDS.has(w.id))
    .map((w) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of w.footprint) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { id: w.id, waterY: getWaterYForLake(w.id), poly: w.footprint, minX, maxX, minZ, maxZ };
    });

  const sampleWaterYAt = (wx: number, wz: number): number => {
    for (const lake of carvedLakes) {
      if (wx >= lake.minX - 6 && wx <= lake.maxX + 6 && wz >= lake.minZ - 6 && wz <= lake.maxZ + 6) {
        if (pointInPolygon(wx, wz, lake.poly)) return lake.waterY;
      }
    }
    return wz >= 120 ? SOUTH_WATER_Y : WATER_Y;
  };

  // 预计算附近 740m 内建筑多边形包围盒（排除高空连廊天桥与已开放室内/trimesh 精模的三山楼 327916194、药学院 1033752659/660/661）
  const skybridgeIds = new Set(['1033752666', '1033752667', '327916194', '1033752659', '1033752660', '1033752661']);
  const nearbyBuildings = buildings
    .filter((b) => Math.hypot(b.center[0], b.center[1]) <= 740 && !skybridgeIds.has(b.id))
    .map((b) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.footprint) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { poly: b.footprint, minX, maxX, minZ, maxZ };
    });

  const dem = raw.dem;
  const sampleRawDem = (wx: number, wz: number): number => {
    const [x, z] = worldToOsm(wx, wz);
    const ext = dem.extent;
    const res = dem.res;
    const hs = dem.heights;
    const u = clamp((x + ext) / (2 * ext), 0, 1) * (res - 1);
    const v = clamp((z + ext) / (2 * ext), 0, 1) * (res - 1);
    const ix = Math.min(res - 2, Math.floor(u));
    const iz = Math.min(res - 2, Math.floor(v));
    const fu = u - ix;
    const fv = v - iz;
    const h00 = hs[iz * res + ix];
    const h10 = hs[iz * res + ix + 1];
    const h01 = hs[(iz + 1) * res + ix];
    const h11 = hs[(iz + 1) * res + ix + 1];
    return (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
  };

  // 沿真实 OSM 湖边路 1484074493 中心线分段插值 X 坐标（用于把高耸后山严格退让至湖边路以西 24~32m 之外，留出疏朗滨湖草坪缓冲带！）
  const LAKESIDE_ROAD_KNOTS: [number, number][] = [
    [-56.0, 36.8],
    [-70.0, 36.2],
    [-80.0, 37.2],
    [-95.0, 27.5],
    [-114.0, 24.7],
    [-140.0, 9.3],
    [-166.0, -2.9],
    [-194.0, -12.7],
    [-226.0, -23.3],
    [-265.0, -52.0],
  ];
  const sampleLakesideRoadX = (wz: number): number => {
    if (wz >= LAKESIDE_ROAD_KNOTS[0][0]) return LAKESIDE_ROAD_KNOTS[0][1];
    for (let i = 0; i < LAKESIDE_ROAD_KNOTS.length - 1; i++) {
      const [z0, x0] = LAKESIDE_ROAD_KNOTS[i];
      const [z1, x1] = LAKESIDE_ROAD_KNOTS[i + 1];
      if (wz >= z1) {
        const t = (wz - z0) / (z1 - z0);
        return x0 + (x1 - x0) * t;
      }
    }
    return LAKESIDE_ROAD_KNOTS[LAKESIDE_ROAD_KNOTS.length - 1][1];
  };

  // 真实地形底层采样（不含路廊削坡微调）：整合 30m SRTM DEM 真实上下坡、北后山、学院台地与真湖盆下沉
  const sampleRawCampusGround = (wx: number, wz: number): number => {
    let rawH = sampleRawDem(wx, wz);

    // 仅在北侧东湖片区与东区外沿维持 -4.15m 下限；南侧中轴谷地与东南玉带河河谷完整释放真实 DEM 起伏！
    const southBasinMask = Math.max(
      smoothstep(108.0, 162.0, wz) *
        smoothstep(-215.0, -165.0, wx) *
        (1 - smoothstep(255.0, 345.0, wx)),
      smoothstep(235.0, 268.0, wz) *
        smoothstep(225.0, 265.0, wx) *
        (1 - smoothstep(615.0, 665.0, wx))
    );
    const minFloor = -4.15 * (1 - southBasinMask) + -7.22 * southBasinMask;
    rawH = Math.max(minFloor, rawH);

    // 仅柔化图书馆正西侧艺术学院门前车行坡道 (wz > -34)，绝不压平图书馆正北/西北后山「学子林」真实山体！
    if (wx > -220 && wx < -52 && wz > -36 && wz < 85) {
      const wxMask = smoothstep(-220, -185, wx) * (1 - smoothstep(-66, -52, wx));
      const wzMask = smoothstep(-36, -12, wz) * (1 - smoothstep(62, 85, wz));
      const mask = wxMask * wzMask;
      const cap = wx > -105 ? 1.65 : 2.35;
      const softCapped = rawH > cap ? cap + (rawH - cap) * 0.16 : rawH;
      rawH = rawH * (1 - mask) + softCapped * mask;
    }

    // 实景重构：图书馆北后方「下湖台阶 → 低洼亲水湖边路 → 宽阔草坪缓冲带 → 高耸林荫后山（学子林主峰 + 梅园北峰）」
    if (wx > -205 && wx < 98 && wz > -265 && wz < -45) {
      const roadX = sampleLakesideRoadX(wz);
      const distWest = roadX - wx; // >0 向西朝向后山，<0 向东朝向东湖

      // (1) 东湖西岸湖边路 1484074493 走廊与 24~28m 宽退让草坪缓冲带：
      //     自馆后路 (z=-57.6, Y≈0.0m) 经石阶梯单调跌落至亲水湖边路 (z<=-70.6, Y=-3.45m，仅高出湖面 +1.0m！)，
      //     并向西延展约 26m 平缓景观草坪缓冲带，使大山巍然矗立于湖边路远处而非贴路压迫！
      const northDrop = smoothstep(-57.6, -70.6, wz);
      const northLimit = 1 - smoothstep(-236.0, -262.0, wz);
      if (distWest > -52.0 && distWest < 52.0 && northDrop > 0.001 && northLimit > 0.001) {
        const eastBand = smoothstep(-52.0, -34.0, distWest);
        const westBufferFade = 1 - smoothstep(22.0, 48.0, distWest);
        const basinBlend = eastBand * westBufferFade * northDrop * northLimit;
        // 湖边路严格保持 -3.45m 亲水标高；向西退让草坪在 8..30m 间微抬至 -2.20m 自然衔接山脚
        const lawnSlope = smoothstep(7.0, 30.0, distWest) * 1.25;
        const targetBasinY = -3.45 + lawnSlope;
        rawH = rawH * (1 - basinBlend) + targetBasinY * basinBlend;
      }

      // (2) 巍峨高耸后山山系（严格退让至湖边路以西 24m+ 起坡！采用多峰包络平滑融合，杜绝环形火山口与陡崖！）
      const southFade = smoothstep(-57.0, -76.0, wz);
      const mountainEastFade = smoothstep(23.0, 52.0, distWest);
      const mountainNorthFade = 1 - smoothstep(-200.0, -234.0, wz);
      const mountainWestFade = smoothstep(-188.0, -148.0, wx);
      const mEnvelope = southFade * mountainEastFade * mountainNorthFade * mountainWestFade;

      if (mEnvelope > 0.001) {
        // 主峰：学子林主峰 (-72, -112)，顶峰 +19.5m（高出湖边路 +23.0m，高出图书馆广场 +19.5m！）
        const dMainX = (wx + 72.0) / 56.0;
        const dMainZ = (wz + 112.0) / 42.0;
        const mainPeak = Math.exp(-(dMainX * dMainX + dMainZ * dMainZ) * 1.05) * 21.7;
        // 北峰：梅园观景峰 (-90, -172)，顶峰 +16.2m（高出湖边路 +19.7m）
        const dNorthX = (wx + 90.0) / 48.0;
        const dNorthZ = (wz + 172.0) / 34.0;
        const northPeak = Math.exp(-(dNorthX * dNorthX + dNorthZ * dNorthZ) * 1.08) * 18.4;
        // 连绵山脊鞍部 (-80, -142)，自然衔接双峰形成真实三山余脉天际线
        const dSaddleX = (wx + 80.0) / 38.0;
        const dSaddleZ = (wz + 142.0) / 32.0;
        const saddleRidge = Math.exp(-(dSaddleX * dSaddleX + dSaddleZ * dSaddleZ) * 1.05) * 15.6;
        // 东半山腰观景肩台 (-28, -98)，为湖畔南登山小路提供中途观景平缓阶地
        const dMidX = (wx + 28.0) / 28.0;
        const dMidZ = (wz + 98.0) / 24.0;
        const midShoulder = Math.exp(-(dMidX * dMidX + dMidZ * dMidZ) * 1.15) * 11.4;

        // 光滑最大包络（Soft-Max / LogSumExp 风格），确保主峰/北峰始终为局部最高点，步道单调缓升！
        const smoothMax2 = (a: number, b: number, k = 2.6) => {
          const hDiff = Math.max(k - Math.abs(a - b), 0) / k;
          return Math.max(a, b) + hDiff * hDiff * k * 0.25;
        };
        const peakLift = smoothMax2(
          smoothMax2(mainPeak, northPeak, 2.8),
          smoothMax2(saddleRidge, midShoulder, 2.4),
          2.2
        );
        const targetMtnY = -2.2 + peakLift;
        rawH = rawH * (1 - mEnvelope) + Math.max(rawH, targetMtnY) * mEnvelope;
      }

      // (3) 三处山体观景台地精准微整平（铺装广场/凉亭/观景台 0 悬空 0 穿草！）
      const dSummit = Math.hypot(wx + 72.0, wz + 112.0);
      if (dSummit < 15.5) {
        const sBlend = 1 - smoothstep(8.6, 15.5, dSummit);
        rawH = rawH * (1 - sBlend) + 19.5 * sBlend;
      }
      const dNorthPeak = Math.hypot(wx + 90.0, wz + 172.0);
      if (dNorthPeak < 12.5) {
        const nBlend = 1 - smoothstep(6.0, 12.5, dNorthPeak);
        rawH = rawH * (1 - nBlend) + 16.2 * nBlend;
      }
      const dMidTerrace = Math.hypot(wx + 28.0, wz + 98.0);
      if (dMidTerrace < 10.5) {
        const tBlend = 1 - smoothstep(4.8, 10.5, dMidTerrace);
        rawH = rawH * (1 - tBlend) + 8.8 * tBlend;
      }
    }

    // 图书馆上台地严格对齐实景弧形前道 (Z<=52.5)，并完整包覆东西两侧停车带 (X∈[-69.0, 68.0])，避免停车带跨落坡沿导致车辆悬空！
    // 馆北后消防车行道 1484074464 (Z∈[-60.2, -46.0], X∈[-76, 72]) 平滑融合整平（先算 dLib 再连续叠加 rearBlend，彻底根除 wz=-46 处的 2.2m 垂直断崖！）
    const dLib = distOutsideRect(wx, wz, -69.0, 68.0, -46.0, 52.5);
    let h: number;
    if (dLib <= 0) {
      h = 0.0;
    } else if (dLib < 22.0) {
      h = rawH * smoothstep(0.0, 22.0, dLib);
    } else {
      h = rawH;
    }
    if (wz < -42.0 && wz >= -74.0 && wx >= -82.0 && wx <= 74.0) {
      const zEnter = 1 - smoothstep(-46.5, -42.0, wz);
      const zHold = zEnter * (1 - smoothstep(-60.2, -71.0, wz));
      const xHold = smoothstep(-82.0, -70.0, wx) * (1 - smoothstep(66.5, 74.0, wx));
      const rearBlend = zHold * xHold;
      const rearTargetY = wx > 50.0 ? -0.28 * smoothstep(50.0, 69.0, wx) : 0.0;
      h = h * (1 - rearBlend) + rearTargetY * rearBlend;
    }

    // 东湖红栏杆平桥西桥台 [82.5, -5.0] 滨湖护坡平滑收低至近水标高 -3.48m（匹配东岸与湖岸石驳岸，杜绝桥面西高东低 1.5m 歪斜！）
    {
      const dWestAbut = Math.hypot((wx - 82.5) * 1.15, (wz + 5.0) * 0.72);
      if (dWestAbut < 10.5 && wx > 75.0) {
        const xGate = smoothstep(75.0, 79.2, wx);
        const abBlend = (1 - smoothstep(2.4, 10.5, dWestAbut)) * xGate;
        h = h * (1 - abBlend) + -3.48 * abBlend;
      }
      // 荷花池汀步石板桥东岸 [76.0, -113.5] 岸坡柔顺收低至 -3.55m，彻底消灭 1.62m 陡坎！
      const dNeAbut = Math.hypot(wx - 76.0, wz + 113.5);
      if (dNeAbut < 9.5) {
        const neBlend = 1 - smoothstep(2.5, 9.5, dNeAbut);
        h = h * (1 - neBlend) + -3.55 * neBlend;
      }
    }

    // 馆后路 → 湖边路主下湖石阶通道 (x≈36.4, z∈[-71.2,-57.6])：沿阶梯底线线性下切 0.18m，100% 杜绝草皮穿台阶或防陷地浮空！
    if (wx >= 31.0 && wx <= 42.0 && wz >= -72.0 && wz <= -57.0) {
      const tZ = clamp((-57.6 - wz) / 13.2, 0, 1);
      const xMask = smoothstep(31.0, 33.6, wx) * (1 - smoothstep(39.2, 42.0, wx));
      const zMask = smoothstep(-57.0, -58.2, wz) * (1 - smoothstep(-70.6, -72.0, wz));
      const stairUnderY = 0.02 + (-3.45 - 0.02) * tZ - Math.sin(tZ * Math.PI) * 0.24;
      const sBlend = xMask * zMask;
      h = h * (1 - sBlend) + Math.min(h, stairUnderY) * sBlend;
    }

    // 馆后路东北角 → 东湖北木栈道桥 (east_north_bridge_west_link: [69.6,-50.6]→[80.0,-54.5]) 单调下湖台阶斜坡（微下切防草皮穿阶）
    if (wx >= 67.5 && wx <= 83.5 && wz >= -62.0 && wz <= -46.0) {
      const tX = clamp((wx - 69.8) / 10.0, 0, 1);
      const zMask = smoothstep(-62.0, -57.5, wz) * (1 - smoothstep(-49.2, -46.0, wz));
      const xMask = smoothstep(67.5, 69.8, wx) * (1 - smoothstep(80.5, 83.5, wx));
      const bBlend = zMask * xMask;
      const bTargetY = -0.32 + (-3.50 - -0.32) * tX - Math.sin(tX * Math.PI) * 0.22;
      h = h * (1 - bBlend) + bTargetY * bBlend;
    }

    // 图书馆南广场双侧车行道与正中微下坡花岗岩广场顺滑线性坡道（Z∈[52.5, 120.0], X∈[-6, 44]），杜绝起伏折痕！
    if (wx > -14.0 && wx < 52.0 && wz >= 51.5 && wz <= 124.0) {
      const xMask = smoothstep(-14.0, -2.0, wx) * (1 - smoothstep(42.5, 52.0, wx));
      const zMask = smoothstep(51.5, 56.0, wz) * (1 - smoothstep(118.0, 124.0, wz));
      const rampT = smoothstep(52.5, 121.5, wz);
      const rampTargetY = -4.22 * rampT;
      const blend = xMask * zMask * 0.92;
      h = h * (1 - blend) + rampTargetY * blend;
    }

    // 真实高地台地：西侧电气学院与计算机学院片区（保留相对双湖中轴大道约 +3.1m 的真实西坡抬升，东向平缓顺坡衔接西湖岸）
    const dElec = distOutsideRect(wx, wz, -180.0, -50.0, 126.0, 256.0);
    if (dElec < 30.0) {
      const flatBlend = 1 - smoothstep(0.0, 30.0, dElec);
      const elecTargetY = -3.15;
      h = h * (1 - flatBlend) + elecTargetY * flatBlend;
    }

    // 东侧医学院主楼旋转台地（顺滑对齐玉带路 -6.85m 并微抬 +0.30m 至 -6.55m，既不悬空又高出东南湖面 0.80m）
    {
      const mdx = wx - 154.85;
      const mdz = wz - 219.01;
      const mlx = mdx * 0.9802 - mdz * 0.1980;
      const mlz = mdx * 0.1980 + mdz * 0.9802;
      const dMed = distOutsideRect(mlx, mlz, -62.0, 62.0, -14.0, 26.0);
      if (dMed < 20.0) {
        const flatBlend = 1 - smoothstep(0.0, 20.0, dMed);
        const medTargetY = -6.55;
        h = h * (1 - flatBlend) + medTargetY * flatBlend;
      }
    }

    // 南主校门前广场（学府路1号门双门楼、弧形翼墙、校名巨石花坛横向整平至真实标高 -6.95m，纵向保留自然微坡）
    {
      const dGate = distOutsideRect(wx, wz, -58.0, 112.0, 396.0, 434.0);
      if (dGate < 18.0) {
        const gateBlend = 1 - smoothstep(0.0, 18.0, dGate);
        const gateTargetY = -6.98 + smoothstep(396.0, 434.0, wz) * 0.16; // 南端学府路略高 +0.16m，入校自然微下坡
        h = h * (1 - gateBlend) + gateTargetY * gateBlend;
      }
    }

    // 药学院三翼合院平整高台（东湖东岸 -3.95m，高出东湖水面 0.70m，保证三翼与东西台阶 0 悬空 0 埋土！）
    {
      const pdx = wx - 166.38;
      const pdz = wz - 4.17;
      const pCos = Math.cos(0.2161);
      const pSin = Math.sin(0.2161);
      const plx = pdx * pCos - pdz * pSin;
      const plz = pdx * pSin + pdz * pCos;
      const dPhar = distOutsideRect(plx, plz, -48.0, 46.0, -21.0, 51.0);
      if (dPhar < 16.0) {
        const flatBlend = 1 - smoothstep(0.0, 16.0, dPhar);
        h = h * (1 - flatBlend) + -3.95 * flatBlend;
      }
    }

    // 机械工程学院主楼与下广场台地（真实微抬地势 -1.65m，流畅过渡至西侧钟灵路与南侧圆形机械学院广场！）
    {
      const mdx = wx - 298.0;
      const mdz = wz - 102.0;
      const mCos = Math.cos(0.205);
      const mSin = Math.sin(0.205);
      const mlx = mdx * mCos - mdz * mSin;
      const mlz = mdx * mSin + mdz * mCos;
      const dMech = distOutsideRect(mlx, mlz, -47.0, 47.0, -36.0, 42.0);
      if (dMech < 22.0) {
        const flatBlend = 1 - smoothstep(0.0, 22.0, dMech);
        h = h * (1 - flatBlend) + -1.65 * flatBlend;
      }
      // 机械学院圆形中心广场 (322, 162, R=23m) 顺滑整平至 -2.55m，形成与大台阶下广场的真实缓坡高差
      const dMechPlaza = Math.hypot(wx - 322.0, wz - 162.0);
      if (dMechPlaza < 36.0) {
        const plazaBlend = 1 - smoothstep(19.0, 36.0, dMechPlaza);
        h = h * (1 - plazaBlend) + -2.55 * plazaBlend;
      }
    }

    // 平滑整平三山楼及其南门广场、台阶、无障碍坡道与北门通道（彻底消除高台基悬空进不去的问题）
    const sdx = wx - 473.54;
    const sdz = wz - 215.69;
    const sCos = Math.cos(0.2033);
    const sSin = Math.sin(0.2033);
    const slx = sdx * sCos - sdz * sSin;
    const slz = sdx * sSin + sdz * sCos;
    const dSanshan = distOutsideRect(slx, slz, -58.0, 58.0, -26.0, 36.0);
    if (dSanshan < 22.0) {
      const flatBlend = 1 - smoothstep(0.0, 22.0, dSanshan);
      const sanshanTargetY = -3.55;
      h = h * (1 - flatBlend) + sanshanTargetY * flatBlend;
    }

    // 三山楼西侧「材料科学与工程学院」平整高台（-4.85m，高出南侧玉带河水面 +2.20m，顺滑衔接玉带路与机械学院南路！）
    {
      const mdx = wx - 323.5;
      const mdz = wz - 235.0;
      const mCos = Math.cos(0.203);
      const mSin = Math.sin(0.203);
      const mlx = mdx * mCos - mdz * mSin;
      const mlz = mdx * mSin + mdz * mCos;
      const dMat = distOutsideRect(mlx, mlz, -42.0, 42.0, -20.0, 22.0);
      if (dMat < 18.0) {
        const flatBlend = 1 - smoothstep(0.0, 18.0, dMat);
        h = h * (1 - flatBlend) + -4.85 * flatBlend;
      }
    }

    // 三山楼背面「物理与电子工程学院（物电学院 327766614）」平整台地 (-2.15m)
    {
      const pdx = wx - 409.1;
      const pdz = wz - 152.9;
      const pCos = Math.cos(0.214);
      const pSin = Math.sin(0.214);
      const plx = pdx * pCos - pdz * pSin;
      const plz = pdx * pSin + pdz * pCos;
      const dPhys = distOutsideRect(plx, plz, -34.0, 34.0, -14.0, 16.0);
      if (dPhys < 16.0) {
        const flatBlend = 1 - smoothstep(0.0, 16.0, dPhys);
        h = h * (1 - flatBlend) + -2.15 * flatBlend;
      }
    }

    // 三山楼正北「讲堂群」(rel 20293313) 平整台地 (-1.95m)
    {
      const dLec = distOutsideRect(wx, wz, 464.0, 518.0, 71.0, 158.0);
      if (dLec < 16.0) {
        const flatBlend = 1 - smoothstep(0.0, 16.0, dLec);
        h = h * (1 - flatBlend) + -1.95 * flatBlend;
      }
    }

    // 实景还原：讲堂群后方高山（真实 OSM 林木山体 way 797344128，X∈[364..470], Z∈[-14..128]，主峰高 +20.5m！）
    if (wx > 358.0 && wx < 474.0 && wz > -20.0 && wz < 134.0) {
      const envX = smoothstep(364.0, 392.0, wx) * (1 - smoothstep(446.0, 466.0, wx));
      const envZ = smoothstep(-14.0, 14.0, wz) * (1 - smoothstep(104.0, 128.0, wz));
      const mEnv = envX * envZ;
      if (mEnv > 0.001) {
        const d1x = (wx - 424.0) / 36.0;
        const d1z = (wz - 54.0) / 38.0;
        const mainPeak = Math.exp(-(d1x * d1x + d1z * d1z) * 1.15) * 21.8;
        const d2x = (wx - 432.0) / 28.0;
        const d2z = (wz - 18.0) / 26.0;
        const northRidge = Math.exp(-(d2x * d2x + d2z * d2z) * 1.18) * 14.6;
        const d3x = (wx - 398.0) / 24.0;
        const d3z = (wz - 68.0) / 26.0;
        const westShoulder = Math.exp(-(d3x * d3x + d3z * d3z) * 1.15) * 12.2;
        const targetHillY = -1.2 + Math.max(mainPeak, northRidge, westShoulder);
        h = h * (1 - mEnv) + Math.max(h, targetHillY) * mEnv;
      }
      // 山顶圆形观景小坪微整平 (424, 54, R=7.5m, Y=+20.5m)
      const dTop = Math.hypot(wx - 424.0, wz - 54.0);
      if (dTop < 12.5) {
        const topBlend = 1 - smoothstep(6.2, 12.5, dTop);
        h = h * (1 - topBlend) + 20.5 * topBlend;
      }
    }

    for (const lake of carvedLakes) {
      const pad = 11.0;
      if (
        wx < lake.minX - pad ||
        wx > lake.maxX + pad ||
        wz < lake.minZ - pad ||
        wz > lake.maxZ + pad
      ) {
        continue;
      }
      if (pointInPolygon(wx, wz, lake.poly)) {
        const dIn = distToPolygonEdges(wx, wz, lake.poly);
        const t = smoothstep(0.0, 5.0, dIn);
        // 真正下沉湖盆：紧贴驳岸即刻下沉至 -0.58m，向湖心深潜至 -2.45m（彻底杜绝水面贴草皮！）
        const bedY = lake.waterY - 2.45;
        const shoreY = lake.waterY - 0.58;
        h = Math.min(h, shoreY * (1 - t) + bedY * t);
      } else {
        const dOut = distToPolygonEdges(wx, wz, lake.poly);
        if (dOut < 10.0) {
          // 柔和抬升低洼湖岸堤顶（高出水面至少 +0.58m，宽 10m 缓坡过渡，彻底消除硬边跳变坑洞！）
          const bankMin = lake.waterY + 0.58;
          const bankBlend = 1 - smoothstep(0.0, 10.0, dOut);
          if (h < bankMin) {
            h = h + (bankMin - h) * bankBlend;
          }
        }
      }
    }

    return h;
  };

  // 构建 3 座实景特征各异的东湖跨河桥梁：
  // 1) 东侧通药学院：实拍平直红褐色栏杆人行桥 (red_flat)
  // 2) 东北荷花池腰部：实拍紧贴水面无栏杆花岗岩汀步石板桥 (stepping_stone)
  // 3) 馆东北亲水连接：暖木栈道景观桥 (timber_boardwalk)
  const makeBridge = (
    id: string,
    name: string,
    style: BridgeSpec['style'],
    pA: Point2D,
    pB: Point2D,
    width: number,
    archLift = 0.12,
    rampLen = 3.2,
    fixedClearanceAboveWater?: number,
    refWaterY = WATER_Y
  ): BridgeSpec => {
    const westEnd: Point2D = pA[0] < pB[0] || (pA[0] === pB[0] && pA[1] <= pB[1]) ? pA : pB;
    const eastEnd: Point2D = westEnd === pA ? pB : pA;
    const bLen = Math.hypot(eastEnd[0] - westEnd[0], eastEnd[1] - westEnd[1]) || 1;
    const westY =
      fixedClearanceAboveWater !== undefined
        ? refWaterY + fixedClearanceAboveWater
        : Math.max(refWaterY + 0.92, sampleRawCampusGround(westEnd[0], westEnd[1]) + 0.05);
    const eastY =
      fixedClearanceAboveWater !== undefined
        ? refWaterY + fixedClearanceAboveWater
        : Math.max(refWaterY + 0.92, sampleRawCampusGround(eastEnd[0], eastEnd[1]) + 0.05);
    return {
      id,
      name,
      style,
      westEnd,
      eastEnd,
      westY,
      eastY,
      archLift,
      dirX: (eastEnd[0] - westEnd[0]) / bLen,
      dirZ: (eastEnd[1] - westEnd[1]) / bLen,
      length: bLen,
      width,
      deckY: (westY + eastY) * 0.5 + archLift * 0.5,
      rampLen,
    };
  };

  const rNorth = roads.find((r) => r.id === '1484074487');
  // 东湖拓宽后，红栏杆平桥两端保持真实平桥标高 (WATER_Y + 1.02 = -3.43m)，与东岸/西驳岸水平齐平，绝不再西高东低！
  const bridgeMain = makeBridge(
    '1484074462',
    '东湖红栏杆平桥（药学院方向）',
    'red_flat',
    [82.5, -5.0],
    [111.5, -13.0],
    4.2,
    0.08,
    2.8,
    1.02
  );
  const bridgeNE = makeBridge(
    '1484074487',
    '荷花池汀步石板桥（馆后东北）',
    'stepping_stone',
    rNorth && rNorth.points.length >= 2 ? rNorth.points[0] : [46.74, -113.66],
    [76.0, -113.5],
    3.4,
    0.0,
    4.6,
    0.34
  );
  const bridgeMidNorth = makeBridge(
    'east_north_bridge',
    '东湖北侧亲水木栈道桥',
    'timber_boardwalk',
    [80.0, -54.5],
    [108.5, -62.5],
    4.0,
    0.14,
    3.2,
    0.96
  );
  // 图书馆后湖中心「湖心观荷亭」亲水连岸木栈道桥（西岸 [47.5,-92] ↔ 湖心亭 [76.5,-92] ↔ 东岸 [96.5,-92]，平直无落差直通两岸！）
  const bridgePavilion = makeBridge(
    'lotus_pavilion_bridge',
    '荷花池湖心亭栈道桥',
    'timber_boardwalk',
    [47.5, -92.0],
    [96.5, -92.0],
    2.9,
    0.0,
    3.8,
    0.52
  );
  // 材料学院正前方跨玉带河亲水浮桥（分段浮筒模块 + 橙白浮箱 + 链绳护栏 + 岸坡引桥，紧贴南河水面 SOUTH_WATER_Y + 0.28m！）
  const bridgeMaterialPontoon = makeBridge(
    'material_pontoon_bridge',
    '材料学院玉带河水上浮桥',
    'pontoon',
    [326.0, 274.5],
    [326.0, 288.5],
    3.4,
    0.0,
    4.2,
    0.28,
    SOUTH_WATER_Y
  );
  // 三山楼西侧实测跨河车行桥（way 1486114134）
  const bridgeSanshanWestRoad = makeBridge(
    'sanshan_west_river_bridge',
    '三山楼西跨河车行桥',
    'red_flat',
    [391.2, 270.0],
    [393.0, 286.2],
    6.8,
    0.18,
    4.2,
    1.15,
    SOUTH_WATER_Y
  );
  // 三山楼南湾实测亲水跨河浮桥（way 1486114147）
  const bridgeSanshanSouthPontoon = makeBridge(
    'sanshan_south_river_bridge',
    '三山楼南湾亲水浮桥',
    'pontoon',
    [455.3, 313.2],
    [493.1, 289.4],
    3.0,
    0.0,
    5.2,
    0.30,
    SOUTH_WATER_Y
  );
  const bridges: BridgeSpec[] = [
    bridgeMain,
    bridgeNE,
    bridgeMidNorth,
    bridgePavilion,
    bridgeMaterialPontoon,
    bridgeSanshanWestRoad,
    bridgeSanshanSouthPontoon,
  ];

  // =========================================================================
  // AAA 全校道路走廊地形自动削坡/填方预烘焙网格（2.0m 精度，一次性耗时 ~8ms，查询 O(1)！）
  // 彻底根治全校 39 条山坡/湖岸道路单侧悬空、草皮反穿路面、以及「必须跳一下才能上路」的顽疾！
  // =========================================================================
  const RG_MIN_X = -350;
  const RG_MAX_X = 670;
  const RG_MIN_Z = -270;
  const RG_MAX_Z = 460;
  const RG_CELL = 2.0;
  const rgCols = Math.ceil((RG_MAX_X - RG_MIN_X) / RG_CELL) + 1; // 511
  const rgRows = Math.ceil((RG_MAX_Z - RG_MIN_Z) / RG_CELL) + 1; // 366
  const rgCount = rgCols * rgRows;
  const rgSumWY = new Float32Array(rgCount);
  const rgSumW = new Float32Array(rgCount);
  const rgMaxBlend = new Float32Array(rgCount);

  const SKIP_GRADE_ROAD_IDS = new Set([
    '1484074443',
    '1484074461',
    '1484074444',
    '1484074446',
    '1484074490',
    'east_north_bridge_west_link',
  ]);
  const bridgeAnchors: { x: number; z: number; y: number }[] = [];
  for (const br of bridges) {
    bridgeAnchors.push(
      { x: br.westEnd[0], z: br.westEnd[1], y: br.westY - 0.04 },
      { x: br.eastEnd[0], z: br.eastEnd[1], y: br.eastY - 0.04 }
    );
  }
  const nearBridgeAnchorY = (px: number, pz: number): number | null => {
    for (const a of bridgeAnchors) {
      if (Math.hypot(px - a.x, pz - a.z) <= 3.2) return a.y;
    }
    return null;
  };
  const isNearAnyBridgeEnd = (px: number, pz: number, r = 6.5): boolean => {
    for (const a of bridgeAnchors) {
      if (Math.hypot(px - a.x, pz - a.z) <= r) return true;
    }
    return false;
  };
  const isCellBlockedForGrading = (wx: number, wz: number): boolean => {
    // 跳过图书馆核心室内地坪与两座馆后下湖花岗岩石阶沟槽
    if (wx > -61.5 && wx < 61.5 && wz > -36.5 && wz < 34.0) return true;
    if (wx >= 31.5 && wx <= 41.5 && wz >= -70.4 && wz <= -57.8) return true;
    if (wx >= 70.8 && wx <= 81.5 && wz >= -58.5 && wz <= -47.5) return true;
    const atBridge = isNearAnyBridgeEnd(wx, wz, 6.2);
    for (const lake of carvedLakes) {
      if (wx < lake.minX - 2.0 || wx > lake.maxX + 2.0 || wz < lake.minZ - 2.0 || wz > lake.maxZ + 2.0) continue;
      if (pointInPolygon(wx, wz, lake.poly)) return true;
      if (!atBridge && distToPolygonEdges(wx, wz, lake.poly) < 1.15) return true;
    }
    return false;
  };

  const gradeCorridors: { pts: Point2D[]; width: number; weightMul: number; linearRamp?: boolean }[] = [];
  for (const r of roads) {
    if (BRIDGE_ROAD_IDS.has(r.id) || SKIP_GRADE_ROAD_IDS.has(r.id)) continue;
    if (!r.points.some(([x, z]) => x >= RG_MIN_X && x <= RG_MAX_X && z >= RG_MIN_Z && z <= RG_MAX_Z)) continue;
    const pts: Point2D[] =
      r.id === '1484074493'
        ? ([[36.2, -70.6] as Point2D, ...r.points.slice(3)])
        : r.points;
    if (pts.length < 2) continue;
    gradeCorridors.push({
      pts,
      width: r.width,
      weightMul: r.id === '1484074463' ? 1.15 : r.kind === 'footway' ? 0.65 : r.kind === 'arterial' ? 1.35 : 1.0,
      linearRamp: r.id === '1484074463',
    });
  }
  // 同步纳入 BoundedEnclaveStage 的额外连通步道与图书馆东西路肩停车带
  gradeCorridors.push(
    { pts: [[-74.0, 38.5], [-98.0, 38.5], [-118.0, 38.5], [-130.0, 38.5]], width: 5.8, weightMul: 0.7 },
    { pts: [[111.5, -13.0], [116.5, -10.5], [120.2, 5.0], [126.5, 22.5], [136.5, 29.2], [150.5, 26.2]], width: 4.8, weightMul: 0.65 },
    { pts: [[-98.0, 115.0], [-102.0, 128.0], [-104.0, 138.0]], width: 4.8, weightMul: 0.65 },
    { pts: [[30.2, -92.0], [38.0, -92.0], [45.0, -92.0]], width: 3.4, weightMul: 0.6 },
    { pts: [[99.0, -92.0], [103.5, -92.0]], width: 3.4, weightMul: 0.6 },
    { pts: [[65.2, -24.0], [65.2, 16.0]], width: 6.2, weightMul: 1.1 },
    { pts: [[-67.2, -22.0], [-67.2, 8.0]], width: 6.0, weightMul: 1.1 }
  );

  for (const cor of gradeCorridors) {
    // 沿中心线以 <= 1.8m 密采样
    const sampled: Point2D[] = [];
    for (let i = 0; i < cor.pts.length - 1; i++) {
      const [x0, z0] = cor.pts[i];
      const [x1, z1] = cor.pts[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      const steps = Math.max(1, Math.ceil(segLen / 1.8));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        sampled.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
    }
    sampled.push(cor.pts[cor.pts.length - 1]);
    if (sampled.length < 2) continue;

    // 采样中线标高（桥头自动锚定桥面高度、且绝不落入水下），再做 3 轮纵向平滑消除孤立尖峰
    const ys = new Float32Array(sampled.length);
    const locked = new Uint8Array(sampled.length);
    for (let i = 0; i < sampled.length; i++) {
      const [sx, sz] = sampled[i];
      const bY = nearBridgeAnchorY(sx, sz);
      if (bY !== null) {
        ys[i] = bY;
        locked[i] = 1;
      } else {
        const rawY = sampleRawCampusGround(sx, sz);
        const wY = sampleWaterYAt(sx, sz);
        ys[i] = Math.max(rawY, wY + 0.50);
      }
    }
    locked[0] = 1;
    locked[sampled.length - 1] = 1;
    if (cor.linearRamp && sampled.length >= 2) {
      // 短坡引道（如东湖红栏杆桥西坡步道 1484074463）沿全长线性匀坡，彻底避免前平后陡折崖！
      let totalL = 0;
      const cumL = new Float32Array(sampled.length);
      for (let i = 1; i < sampled.length; i++) {
        totalL += Math.hypot(sampled[i][0] - sampled[i - 1][0], sampled[i][1] - sampled[i - 1][1]);
        cumL[i] = totalL;
      }
      const yStart = ys[0];
      const yEnd = ys[sampled.length - 1];
      for (let i = 1; i < sampled.length - 1; i++) {
        const f = totalL > 1e-4 ? cumL[i] / totalL : i / (sampled.length - 1);
        ys[i] = yStart + (yEnd - yStart) * f;
      }
    } else {
      const tmpY = new Float32Array(sampled.length);
      for (let pass = 0; pass < 4; pass++) {
        tmpY.set(ys);
        for (let i = 1; i < sampled.length - 1; i++) {
          if (locked[i]) continue;
          tmpY[i] = ys[i - 1] * 0.25 + ys[i] * 0.5 + ys[i + 1] * 0.25;
        }
        ys.set(tmpY);
      }
    }

    const coreR = cor.width * 0.5 + 0.42;
    const outerR = coreR + clamp(cor.width * 0.50, 3.5, 5.8);
    const outerRSq = outerR * outerR;

    for (let i = 0; i < sampled.length; i++) {
      const [cx, cz] = sampled[i];
      if (cx < RG_MIN_X - outerR || cx > RG_MAX_X + outerR || cz < RG_MIN_Z - outerR || cz > RG_MAX_Z + outerR) continue;
      const cy = ys[i];
      const c0 = Math.max(0, Math.floor((cx - outerR - RG_MIN_X) / RG_CELL));
      const c1 = Math.min(rgCols - 1, Math.ceil((cx + outerR - RG_MIN_X) / RG_CELL));
      const r0 = Math.max(0, Math.floor((cz - outerR - RG_MIN_Z) / RG_CELL));
      const r1 = Math.min(rgRows - 1, Math.ceil((cz + outerR - RG_MIN_Z) / RG_CELL));
      for (let gz = r0; gz <= r1; gz++) {
        const wz = RG_MIN_Z + gz * RG_CELL;
        const dz = wz - cz;
        const dz2 = dz * dz;
        const rowOff = gz * rgCols;
        for (let gx = c0; gx <= c1; gx++) {
          const wx = RG_MIN_X + gx * RG_CELL;
          const dx = wx - cx;
          const d2 = dx * dx + dz2;
          if (d2 >= outerRSq) continue;
          const d = Math.sqrt(d2);
          const w = d <= coreR ? 1.0 : 1.0 - smoothstep(coreR, outerR, d);
          if (w <= 0.002) continue;
          const idx = rowOff + gx;
          // 路床本体 (w===1) 赋予极高权重，绝不被相邻道路外坡边肩拉歪；两条交叉路则在路心平滑融合
          const prio = (w >= 0.999 ? 64.0 : w * w * w * w) * cor.weightMul;
          rgSumWY[idx] += prio * cy;
          rgSumW[idx] += prio;
          if (w > rgMaxBlend[idx]) rgMaxBlend[idx] = w;
        }
      }
    }
  }

  // 坍缩为单张增量高度网格 rgDeltaH（仅在受道路影响格点计算基准地形差，未影响区域恒为 0）
  const rgDeltaH = new Float32Array(rgCount);
  for (let gz = 0; gz < rgRows; gz++) {
    const wz = RG_MIN_Z + gz * RG_CELL;
    const rowOff = gz * rgCols;
    for (let gx = 0; gx < rgCols; gx++) {
      const idx = rowOff + gx;
      const blend = rgMaxBlend[idx];
      if (blend <= 0.002 || rgSumW[idx] <= 1e-6) continue;
      const wx = RG_MIN_X + gx * RG_CELL;
      if (isCellBlockedForGrading(wx, wz)) {
        rgMaxBlend[idx] = 0;
        continue;
      }
      const targetY = rgSumWY[idx] / rgSumW[idx];
      const baseY = sampleRawCampusGround(wx, wz);
      const rawDelta = clamp(targetY - baseY, -4.2, 4.2);
      rgDeltaH[idx] = rawDelta * blend;
    }
  }
  // 对非核心路床的边坡过渡带做 1 轮柔和 3×3 滤波，保证草坡护肩顺滑无折痕
  const rgDeltaSmooth = new Float32Array(rgDeltaH);
  for (let gz = 1; gz < rgRows - 1; gz++) {
    const rowOff = gz * rgCols;
    for (let gx = 1; gx < rgCols - 1; gx++) {
      const idx = rowOff + gx;
      if (rgMaxBlend[idx] >= 0.96 || (rgMaxBlend[idx] === 0 && rgDeltaH[idx - 1] === 0 && rgDeltaH[idx + 1] === 0 && rgDeltaH[idx - rgCols] === 0 && rgDeltaH[idx + rgCols] === 0)) {
        continue;
      }
      const wx = RG_MIN_X + gx * RG_CELL;
      const wz = RG_MIN_Z + gz * RG_CELL;
      if (isCellBlockedForGrading(wx, wz)) continue;
      rgDeltaSmooth[idx] =
        rgDeltaH[idx] * 0.4 +
        (rgDeltaH[idx - 1] + rgDeltaH[idx + 1] + rgDeltaH[idx - rgCols] + rgDeltaH[idx + rgCols]) * 0.15;
    }
  }

  const sampleRoadGradeDelta = (wx: number, wz: number): number => {
    if (wx < RG_MIN_X || wx >= RG_MAX_X || wz < RG_MIN_Z || wz >= RG_MAX_Z) return 0;
    const fx = (wx - RG_MIN_X) / RG_CELL;
    const fz = (wz - RG_MIN_Z) / RG_CELL;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    if (ix < 0 || ix >= rgCols - 1 || iz < 0 || iz >= rgRows - 1) return 0;
    const tx = fx - ix;
    const tz = fz - iz;
    const r0 = iz * rgCols + ix;
    const r1 = r0 + rgCols;
    const d00 = rgDeltaSmooth[r0];
    const d10 = rgDeltaSmooth[r0 + 1];
    const d01 = rgDeltaSmooth[r1];
    const d11 = rgDeltaSmooth[r1 + 1];
    if (d00 === 0 && d10 === 0 && d01 === 0 && d11 === 0) return 0;
    return (d00 * (1 - tx) + d10 * tx) * (1 - tz) + (d01 * (1 - tx) + d11 * tx) * tz;
  };

  const sampleGroundHeight = (wx: number, wz: number): number =>
    sampleRawCampusGround(wx, wz) + sampleRoadGradeDelta(wx, wz);

  // 采样全部桥梁、湖心亭亲水平台及引道表面高度（支持微拱桥面，范围外返回 null）
  const sampleBridgeHeight = (wx: number, wz: number): number | null => {
    // 馆后荷花池湖心观荷亭 8.6m×8.6m 亲水木平台（与湖心亭栈道桥等高无缝衔接，绝不误判落水！）
    if (Math.abs(wx - 76.5) <= 4.6 && Math.abs(wz + 92.0) <= 4.6) {
      return WATER_Y + 0.52;
    }
    for (const br of bridges) {
      const rx = wx - br.westEnd[0];
      const rz = wz - br.westEnd[1];
      const s = rx * br.dirX + rz * br.dirZ;
      const lateral = Math.abs(-rx * br.dirZ + rz * br.dirX);
      if (lateral > br.width * 0.5 + 0.45) continue;
      if (s < -br.rampLen || s > br.length + br.rampLen) continue;

      if (s >= 0 && s <= br.length) {
        const u = s / br.length;
        return br.westY * (1 - u) + br.eastY * u + Math.sin(u * Math.PI) * br.archLift;
      }
      if (s < 0) {
        const farX = br.westEnd[0] - br.dirX * br.rampLen;
        const farZ = br.westEnd[1] - br.dirZ * br.rampLen;
        const farY = sampleGroundHeight(farX, farZ) + 0.036;
        const t = clamp(-s / br.rampLen, 0, 1);
        return br.westY * (1 - t) + farY * t;
      }
      const farX = br.eastEnd[0] + br.dirX * br.rampLen;
      const farZ = br.eastEnd[1] + br.dirZ * br.rampLen;
      const farY = sampleGroundHeight(farX, farZ) + 0.036;
      const t = clamp((s - br.length) / br.rampLen, 0, 1);
      return br.eastY * (1 - t) + farY * t;
    }
    return null;
  };

  const sampleDriveSurfaceHeight = (wx: number, wz: number): number => {
    const bh = sampleBridgeHeight(wx, wz);
    return bh !== null ? bh : sampleGroundHeight(wx, wz);
  };

  const isBlockedByWater = (wx: number, wz: number, margin = 0.6): boolean => {
    if (sampleBridgeHeight(wx, wz) !== null) return false; // 桥上允许跨水通行
    for (const lake of carvedLakes) {
      if (
        wx < lake.minX - margin ||
        wx > lake.maxX + margin ||
        wz < lake.minZ - margin ||
        wz > lake.maxZ + margin
      ) {
        continue;
      }
      if (pointInPolygon(wx, wz, lake.poly)) return true;
      if (margin > 0 && distToPolygonEdges(wx, wz, lake.poly) < margin) return true;
    }
    return false;
  };

  const isPointInBuilding = (wx: number, wz: number, margin = 0.6): boolean => {
    // 仅检测不可进入的外部周边学院建筑；图书馆主体已开放室内，改由 Rapier 真实墙体射线探测允许骑车/驾车进大门！
    for (const b of nearbyBuildings) {
      if (
        wx < b.minX - margin ||
        wx > b.maxX + margin ||
        wz < b.minZ - margin ||
        wz > b.maxZ + margin
      ) {
        continue;
      }
      if (pointInPolygon(wx, wz, b.poly)) return true;
      if (margin > 0 && distToPolygonEdges(wx, wz, b.poly) < margin) return true;
    }
    return false;
  };

  return {
    waterY: WATER_Y,
    southWaterY: SOUTH_WATER_Y,
    azimuthRad: a,
    shiftX: LIBRARY_SHIFT_X,
    shiftZ: LIBRARY_SHIFT_Z,
    bridge: bridgeMain,
    bridges,
    libraryFootprint,
    waters,
    roads,
    buildings,
    pois,
    areas,
    osmToWorld,
    worldToOsm,
    sampleGroundHeight,
    sampleBridgeHeight,
    sampleDriveSurfaceHeight,
    getWaterYForLake,
    sampleWaterYAt,
    isBlockedByWater,
    isPointInBuilding,
  };
}
