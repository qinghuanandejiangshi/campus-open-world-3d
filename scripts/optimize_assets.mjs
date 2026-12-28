/**
 * 安全批量压缩 public/spatial-assets/ 下全部 GLB：
 * - 使用 --palette false --flatten false --join false --instance false --simplify false
 *   严格保留所有材质名、骨骼节点名、动画轨道与载具可动部件名
 * - 逐文件对比压缩前后元数据，任一校验失败立即回滚
 *
 * 使用方法：
 *   npm i -D @gltf-transform/cli
 *   GLTF_TRANSFORM_BIN=./node_modules/.bin/gltf-transform node scripts/optimize_assets.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BIN = process.env.GLTF_TRANSFORM_BIN || 'gltf-transform';
const ROOT = path.resolve(process.cwd(), 'public/spatial-assets');
const TMP_OUT = path.join(os.tmpdir(), `campus_opt_${process.pid}.glb`);

function walkGlbs(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkGlbs(p, out);
    else if (ent.name.endsWith('.glb')) out.push(p);
  }
  return out;
}

function readGlbMeta(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Invalid GLB header: ${filePath}`);
  }
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + len).toString('utf8'));
  const materials = new Set((json.materials || []).map((m) => m.name).filter(Boolean));
  const nodes = new Set((json.nodes || []).map((n) => n.name).filter(Boolean));
  const animCount = (json.animations || []).length;
  return { size: buf.length, materials, nodes, animCount };
}

const MUST_KEEP_NODES = [
  'FrontForkGroup',
  'FrontWheel',
  'RearWheel',
  'CrankGroup',
  'RightHand',
  'LeftHand',
  'LeftUpLeg',
  'RightUpLeg',
  'LeftArm',
  'RightArm',
  'Hips',
];

function fmtKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function main() {
  if (!fs.existsSync(ROOT)) {
    console.error(`未找到目录: ${ROOT}`);
    process.exit(1);
  }
  const files = walkGlbs(ROOT).sort();
  let totalBefore = 0;
  let totalAfter = 0;
  let skipped = 0;
  let rollbacks = 0;

  console.log(`开始压缩 ${files.length} 个 GLB 文件...\n`);
  console.log('文件 | 压缩前 | 压缩后 | 缩减 | 状态');
  console.log('---|---|---|---|---');

  for (const file of files) {
    const rel = path.relative(process.cwd(), file);
    const isRigOrAnim = rel.includes('/characters/') || rel.includes('campus-bicycle');
    const before = readGlbMeta(file);
    totalBefore += before.size;

    const args = [
      'optimize',
      file,
      TMP_OUT,
      '--compress', 'meshopt',
      '--meshopt-level', 'high',
      '--texture-compress', 'webp',
      '--texture-size', '1024',
      '--palette', 'false',
      '--flatten', 'false',
      '--join', 'false',
      '--instance', 'false',
      '--simplify', 'false',
      '--prune-solid-textures', 'false',
      '--prune', isRigOrAnim ? 'false' : 'true',
      '--prune-attributes', isRigOrAnim ? 'false' : 'true',
    ];

    try {
      execFileSync(BIN, args, { stdio: 'pipe' });
      const after = readGlbMeta(TMP_OUT);

      const missingMats = [...before.materials].filter((m) => !after.materials.has(m));
      const missingNodes = MUST_KEEP_NODES.filter((k) => before.nodes.has(k) && !after.nodes.has(k));
      const animMismatch = before.animCount !== after.animCount;

      if (missingMats.length > 0 || missingNodes.length > 0 || animMismatch) {
        console.log(`${rel} | ${fmtKb(before.size)} | ${fmtKb(after.size)} | - | ROLLBACK`);
        totalAfter += before.size;
        rollbacks++;
        continue;
      }

      if (after.size >= before.size) {
        console.log(`${rel} | ${fmtKb(before.size)} | ${fmtKb(before.size)} | 0% | SKIP`);
        totalAfter += before.size;
        skipped++;
        continue;
      }

      fs.copyFileSync(TMP_OUT, file);
      totalAfter += after.size;
      const pct = (((before.size - after.size) / before.size) * 100).toFixed(1);
      console.log(`${rel} | ${fmtKb(before.size)} | ${fmtKb(after.size)} | -${pct}% | OK`);
    } catch (err) {
      const msg = String(err?.stderr || err?.message || err).split('\n')[0];
      console.log(`${rel} | ${fmtKb(before.size)} | ${fmtKb(before.size)} | - | ERR(${msg})`);
      totalAfter += before.size;
      rollbacks++;
    } finally {
      if (fs.existsSync(TMP_OUT)) fs.unlinkSync(TMP_OUT);
    }
  }

  const savedMb = ((totalBefore - totalAfter) / (1024 * 1024)).toFixed(2);
  const totalPct = totalBefore > 0 ? (((totalBefore - totalAfter) / totalBefore) * 100).toFixed(1) : '0.0';
  console.log('\n========================================');
  console.log(`汇总: ${(totalBefore / (1024 * 1024)).toFixed(2)} MB -> ${(totalAfter / (1024 * 1024)).toFixed(2)} MB (节省 ${savedMb} MB, -${totalPct}%)`);
  console.log(`跳过: ${skipped}, 回滚/异常: ${rollbacks}`);
}

main();
