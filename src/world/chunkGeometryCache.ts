import * as THREE from "three";
import { SOURCE_SHA } from "../buildInfo";

const DB_NAME = "aether-chunk-geometry";
const STORE = "chunks";
const VERSION = 1;

export interface PackedGeometry {
  position: Float32Array;
  normal?: Float32Array;
  uv?: Float32Array;
  color?: Float32Array;
  index?: Uint32Array;
}

export interface PackedChunk {
  land?: PackedGeometry;
  water?: PackedGeometry;
  collisionLand?: PackedGeometry;
  collisionWater?: PackedGeometry;
  buildings?: PackedGeometry;
}

function cacheKey(locationId: string, chunkId: string): string {
  return `${SOURCE_SHA}|${locationId}|${chunkId}|${VERSION}`;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export function packGeometry(geometry: THREE.BufferGeometry): PackedGeometry {
  const position = geometry.getAttribute("position");
  const packed: PackedGeometry = { position: new Float32Array(position.array as ArrayLike<number>) };
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  const color = geometry.getAttribute("color");
  if (normal) packed.normal = new Float32Array(normal.array as ArrayLike<number>);
  if (uv) packed.uv = new Float32Array(uv.array as ArrayLike<number>);
  if (color) packed.color = new Float32Array(color.array as ArrayLike<number>);
  if (geometry.index) packed.index = new Uint32Array(geometry.index.array as ArrayLike<number>);
  return packed;
}

export function geometryFromPack(packed: PackedGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(packed.position, 3));
  if (packed.normal) geometry.setAttribute("normal", new THREE.BufferAttribute(packed.normal, 3));
  if (packed.uv) geometry.setAttribute("uv", new THREE.BufferAttribute(packed.uv, 2));
  if (packed.color) geometry.setAttribute("color", new THREE.BufferAttribute(packed.color, 3));
  if (packed.index) geometry.setIndex(new THREE.BufferAttribute(packed.index, 1));
  return geometry;
}

export async function readChunkCache(locationId: string, chunkIds: string[]): Promise<Map<string, PackedChunk>> {
  const found = new Map<string, PackedChunk>();
  const db = await openDb();
  if (!db) return found;
  await Promise.all(
    chunkIds.map(
      (chunkId) =>
        new Promise<void>((resolve) => {
          const request = db.transaction(STORE, "readonly").objectStore(STORE).get(cacheKey(locationId, chunkId));
          request.onsuccess = () => {
            if (request.result) found.set(chunkId, request.result as PackedChunk);
            resolve();
          };
          request.onerror = () => resolve();
        }),
    ),
  );
  db.close();
  return found;
}

export async function writeChunkCache(locationId: string, chunkId: string, packed: PackedChunk): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(packed, cacheKey(locationId, chunkId));
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
  });
  db.close();
}
