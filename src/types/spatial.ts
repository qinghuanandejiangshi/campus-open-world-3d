export type AssetCategory = 'buildings' | 'characters' | 'props' | 'vegetation';

export interface SpatialRegistryEntry {
  id: string;
  name: string;
  category: AssetCategory;
  manifestUrl: string;
}

export interface SpatialRegistryIndex {
  version: string;
  description: string;
  defaultCharacter: string;
  defaultZone: string;
  assets: SpatialRegistryEntry[];
}

export interface SpatialAssetManifest {
  id: string;
  name: string;
  category: AssetCategory;
  version: string;
  license?: string;
  model?: string;
  externalModelUrl?: string;
  dimensions?: { width: number; depth: number; height: number };
  heightMeters?: number;
  origin: 'bottom-center' | 'auto-ground';
  facingAxis?: string;
  collider?: 'trimesh' | 'box' | 'none';
  blenderReady?: boolean;
  references?: string[];
  description?: string;
  capsule?: { radius: number; halfHeight: number };
  animations?: Record<string, string>;
}

export interface ZonePlacement {
  assetId: string;
  pos: [number, number, number];
  rotY: number;
  scale: number;
}

export interface ZoneTeleport {
  id: string;
  label: string;
  desc: string;
  pos: [number, number, number];
  yaw: number;
  pitch: number;
}

export interface ZoneConfig {
  id: string;
  name: string;
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  lake: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    waterY: number;
  };
  teleports: ZoneTeleport[];
  placements: ZonePlacement[];
}
