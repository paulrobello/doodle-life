import type { ArtworkBounds } from "../artwork/analysis";

export interface RasterSkeletonPoint {
  readonly x: number;
  readonly y: number;
}

export interface RasterSkeletonNode extends RasterSkeletonPoint {
  readonly id: number;
  readonly kind: "endpoint" | "junction";
}

export interface RasterSkeletonEdge {
  readonly id: number;
  readonly startNode: number;
  readonly endNode: number;
  readonly length: number;
  readonly points: readonly RasterSkeletonPoint[];
}

export type RasterTerminalBranchKind = "left-arm" | "right-arm" | "left-leg" | "right-leg";

export interface RasterTerminalBranch {
  readonly kind: RasterTerminalBranchKind;
  readonly attachment: RasterSkeletonPoint;
  readonly bend: RasterSkeletonPoint;
  readonly tip: RasterSkeletonPoint;
  readonly length: number;
}

export interface RasterSkeletonAnalysis {
  readonly skeletonMask: Uint8Array;
  readonly skeletonPixelCount: number;
  readonly nodes: readonly RasterSkeletonNode[];
  readonly edges: readonly RasterSkeletonEdge[];
  readonly headCenter: RasterSkeletonPoint | null;
  readonly terminalBranches: readonly RasterTerminalBranch[];
}

interface MutableNode {
  readonly id: number;
  readonly indices: readonly number[];
  readonly kind: RasterSkeletonNode["kind"];
  readonly x: number;
  readonly y: number;
}

interface TerminalPath {
  readonly attachment: RasterSkeletonPoint;
  readonly pointsFromAttachment: readonly RasterSkeletonPoint[];
  readonly tip: RasterSkeletonPoint;
  readonly length: number;
}

const NEIGHBOR_OFFSETS = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
] as const;

export function analyzeRasterSkeleton(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  bounds: ArtworkBounds,
): RasterSkeletonAnalysis {
  const skeletonMask = thinRasterMask(mask, width, height);
  const { edges, nodes } = createSkeletonGraph(skeletonMask, width, height);
  const terminalPaths = collectTerminalPaths(nodes, edges);
  return {
    skeletonMask,
    skeletonPixelCount: skeletonMask.reduce((sum, value) => sum + value, 0),
    nodes,
    edges,
    headCenter: findHeadCenter(terminalPaths, bounds),
    terminalBranches: classifyTerminalBranches(terminalPaths, bounds),
  };
}

/** Returns a one-pixel medial axis without mutating the source mask. */
export function thinRasterMask(mask: Uint8ClampedArray, width: number, height: number): Uint8Array {
  assertMaskDimensions(mask, width, height);
  const paddedWidth = width + 2;
  const paddedHeight = height + 2;
  const padded = new Uint8Array(paddedWidth * paddedHeight);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      padded[(y + 1) * paddedWidth + x + 1] = mask[y * width + x] === 0 ? 0 : 1;
    }
  }

  let changed = true;
  while (changed) {
    changed = removeThinningPixels(padded, paddedWidth, paddedHeight, false);
    changed = removeThinningPixels(padded, paddedWidth, paddedHeight, true) || changed;
  }
  const result = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      result[y * width + x] = padded[(y + 1) * paddedWidth + x + 1] ?? 0;
    }
  }
  return result;
}

function removeThinningPixels(
  mask: Uint8Array,
  width: number,
  height: number,
  secondPass: boolean,
): boolean {
  const removals: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      if (mask[index] === 0) {
        continue;
      }
      const neighbors = orderedNeighborValues(mask, width, x, y);
      const count = neighbors.reduce((sum, value) => sum + value, 0);
      if (count < 2 || count > 6 || foregroundTransitions(neighbors) !== 1) {
        continue;
      }
      const north = neighbors[0] ?? 0;
      const east = neighbors[2] ?? 0;
      const south = neighbors[4] ?? 0;
      const west = neighbors[6] ?? 0;
      const firstConstraint = secondPass ? north * east * west === 0 : north * east * south === 0;
      const secondConstraint = secondPass ? north * south * west === 0 : east * south * west === 0;
      if (firstConstraint && secondConstraint) {
        removals.push(index);
      }
    }
  }
  for (const index of removals) {
    mask[index] = 0;
  }
  return removals.length > 0;
}

function orderedNeighborValues(
  mask: Uint8Array,
  width: number,
  x: number,
  y: number,
): readonly number[] {
  const height = mask.length / width;
  return NEIGHBOR_OFFSETS.map(([offsetX, offsetY]) => {
    const neighborX = x + offsetX;
    const neighborY = y + offsetY;
    return neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height
      ? 0
      : (mask[neighborY * width + neighborX] ?? 0);
  });
}

function foregroundTransitions(neighbors: readonly number[]): number {
  let transitions = 0;
  for (let index = 0; index < neighbors.length; index += 1) {
    if (neighbors[index] === 0 && neighbors[(index + 1) % neighbors.length] === 1) {
      transitions += 1;
    }
  }
  return transitions;
}

function createSkeletonGraph(
  skeleton: Uint8Array,
  width: number,
  height: number,
): {
  readonly nodes: readonly RasterSkeletonNode[];
  readonly edges: readonly RasterSkeletonEdge[];
} {
  const degrees = new Uint8Array(skeleton.length);
  for (let index = 0; index < skeleton.length; index += 1) {
    if (skeleton[index] !== 0) {
      const neighbors = skeletonNeighbors(skeleton, width, height, index);
      const x = index % width;
      const y = Math.floor(index / width);
      const transitions = foregroundTransitions(orderedNeighborValues(skeleton, width, x, y));
      degrees[index] = neighbors.length <= 1 ? neighbors.length : transitions >= 3 ? 3 : 2;
    }
  }

  const keyPixels = new Uint8Array(skeleton.length);
  for (let index = 0; index < skeleton.length; index += 1) {
    if (skeleton[index] !== 0 && degrees[index] !== 2) {
      keyPixels[index] = 1;
    }
  }
  const nodeByPixel = new Int32Array(skeleton.length).fill(-1);
  const mutableNodes: MutableNode[] = [];
  for (let start = 0; start < keyPixels.length; start += 1) {
    if (keyPixels[start] === 0 || nodeByPixel[start] >= 0) {
      continue;
    }
    const pending = [start];
    const indices: number[] = [];
    nodeByPixel[start] = mutableNodes.length;
    for (let cursor = 0; cursor < pending.length; cursor += 1) {
      const current = pending[cursor];
      if (current === undefined) {
        continue;
      }
      indices.push(current);
      for (const neighbor of skeletonNeighbors(keyPixels, width, height, current)) {
        if (nodeByPixel[neighbor] < 0) {
          nodeByPixel[neighbor] = mutableNodes.length;
          pending.push(neighbor);
        }
      }
    }
    const id = mutableNodes.length;
    mutableNodes.push({
      id,
      indices,
      kind: indices.some((index) => degrees[index] >= 3) ? "junction" : "endpoint",
      x: indices.reduce((sum, index) => sum + (index % width), 0) / indices.length,
      y: indices.reduce((sum, index) => sum + Math.floor(index / width), 0) / indices.length,
    });
  }

  const visitedTransitions = new Set<string>();
  const edges: RasterSkeletonEdge[] = [];
  for (const node of mutableNodes) {
    for (const startIndex of node.indices) {
      for (const nextIndex of skeletonNeighbors(skeleton, width, height, startIndex)) {
        if (nodeByPixel[nextIndex] === node.id) {
          continue;
        }
        const transition = transitionKey(startIndex, nextIndex);
        if (visitedTransitions.has(transition)) {
          continue;
        }
        const traced = traceEdge(
          skeleton,
          width,
          height,
          nodeByPixel,
          startIndex,
          nextIndex,
          visitedTransitions,
        );
        if (traced === null || traced.endNode === node.id) {
          continue;
        }
        const startPoint = { x: node.x, y: node.y };
        const endNode = mutableNodes[traced.endNode];
        if (endNode === undefined) {
          continue;
        }
        const points = [
          startPoint,
          ...traced.indices.map((index) => ({
            x: index % width,
            y: Math.floor(index / width),
          })),
          { x: endNode.x, y: endNode.y },
        ];
        edges.push({
          id: edges.length,
          startNode: node.id,
          endNode: traced.endNode,
          points,
          length: polylineLength(points),
        });
      }
    }
  }

  return {
    nodes: mutableNodes.map(({ id, kind, x, y }) => ({ id, kind, x, y })),
    edges,
  };
}

function traceEdge(
  skeleton: Uint8Array,
  width: number,
  height: number,
  nodeByPixel: Int32Array,
  startIndex: number,
  nextIndex: number,
  visited: Set<string>,
): { readonly endNode: number; readonly indices: readonly number[] } | null {
  let previous = startIndex;
  let current = nextIndex;
  const indices: number[] = [];
  while (true) {
    visited.add(transitionKey(previous, current));
    const nodeId = nodeByPixel[current];
    if (nodeId >= 0) {
      return { endNode: nodeId, indices };
    }
    indices.push(current);
    const candidates = skeletonNeighbors(skeleton, width, height, current).filter(
      (index) => index !== previous && !visited.has(transitionKey(current, index)),
    );
    const next = candidates.sort(
      (left, right) =>
        continuationScore(previous, current, right, width) -
        continuationScore(previous, current, left, width),
    )[0];
    if (next === undefined || indices.length > skeleton.length) {
      return null;
    }
    previous = current;
    current = next;
  }
}

function continuationScore(previous: number, current: number, next: number, width: number): number {
  const incomingX = (current % width) - (previous % width);
  const incomingY = Math.floor(current / width) - Math.floor(previous / width);
  const outgoingX = (next % width) - (current % width);
  const outgoingY = Math.floor(next / width) - Math.floor(current / width);
  return (
    (incomingX * outgoingX + incomingY * outgoingY) /
    Math.max(1, Math.hypot(incomingX, incomingY) * Math.hypot(outgoingX, outgoingY))
  );
}

function collectTerminalPaths(
  nodes: readonly RasterSkeletonNode[],
  edges: readonly RasterSkeletonEdge[],
): readonly TerminalPath[] {
  const terminalPaths: TerminalPath[] = [];
  for (const edge of edges) {
    const start = nodes[edge.startNode];
    const end = nodes[edge.endNode];
    if (start === undefined || end === undefined || start.kind === end.kind) {
      continue;
    }
    const endpointAtStart = start.kind === "endpoint";
    const pointsFromAttachment = endpointAtStart ? [...edge.points].reverse() : edge.points;
    const attachment = pointsFromAttachment[0];
    const tip = pointsFromAttachment.at(-1);
    if (attachment === undefined || tip === undefined) {
      continue;
    }
    terminalPaths.push({ attachment, tip, pointsFromAttachment, length: edge.length });
  }
  return terminalPaths;
}

function findHeadCenter(
  paths: readonly TerminalPath[],
  bounds: ArtworkBounds,
): RasterSkeletonPoint | null {
  return findHeadPath(paths, bounds)?.tip ?? null;
}

function findHeadPath(paths: readonly TerminalPath[], bounds: ArtworkBounds): TerminalPath | null {
  return (
    paths
      .filter(
        (path) =>
          path.length >= bounds.height * 0.12 &&
          path.tip.y < path.attachment.y - bounds.height * 0.08,
      )
      .sort((left, right) => right.length - left.length)[0] ?? null
  );
}

function classifyTerminalBranches(
  terminalPaths: readonly TerminalPath[],
  bounds: ArtworkBounds,
): readonly RasterTerminalBranch[] {
  const minimumLength = Math.max(8, bounds.height * 0.11);
  const downward = terminalPaths.filter(
    (path) =>
      path.length >= minimumLength && path.tip.y >= path.attachment.y - bounds.height * 0.05,
  );
  if (downward.length < 2) {
    return [];
  }
  const headPath = findHeadPath(terminalPaths, bounds);
  if (headPath === null) {
    return [];
  }
  const attachmentRadius = Math.max(6, bounds.width * 0.08);
  const armCandidates = downward
    .filter(
      (path) =>
        Math.hypot(
          path.attachment.x - headPath.attachment.x,
          path.attachment.y - headPath.attachment.y,
        ) <= attachmentRadius,
    )
    .sort((left, right) => right.length - left.length)
    .slice(0, 2);
  const arms = pickSides(armCandidates, bounds);
  if (arms === null) {
    return [];
  }
  const byAttachment = downward
    .filter((path) => !armCandidates.includes(path))
    .sort((left, right) => right.attachment.y - left.attachment.y || right.length - left.length);
  const legCandidates = byAttachment.slice(0, 2);
  const legs = pickSides(legCandidates, bounds);
  const branches: RasterTerminalBranch[] = [
    createTerminalBranch("left-arm", arms.left),
    createTerminalBranch("right-arm", arms.right),
  ];
  if (legs !== null) {
    branches.push(
      createTerminalBranch("left-leg", legs.left),
      createTerminalBranch("right-leg", legs.right),
    );
  }
  return branches;
}

function pickSides(
  paths: readonly TerminalPath[],
  bounds: ArtworkBounds,
): { readonly left: TerminalPath; readonly right: TerminalPath } | null {
  const centerX = bounds.x + (bounds.width - 1) / 2;
  const left = paths.filter((path) => path.tip.x < centerX).sort((a, b) => b.length - a.length)[0];
  const right = paths
    .filter((path) => path.tip.x >= centerX)
    .sort((a, b) => b.length - a.length)[0];
  return left === undefined || right === undefined ? null : { left, right };
}

function createTerminalBranch(
  kind: RasterTerminalBranchKind,
  path: TerminalPath,
): RasterTerminalBranch {
  return {
    kind,
    attachment: path.attachment,
    bend: pointAtDistance(path.pointsFromAttachment, path.length / 2),
    tip: path.tip,
    length: path.length,
  };
}

function pointAtDistance(
  points: readonly RasterSkeletonPoint[],
  targetDistance: number,
): RasterSkeletonPoint {
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    if (start === undefined || end === undefined) {
      continue;
    }
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (traversed + length >= targetDistance) {
      const progress = length === 0 ? 0 : (targetDistance - traversed) / length;
      return {
        x: start.x + (end.x - start.x) * progress,
        y: start.y + (end.y - start.y) * progress,
      };
    }
    traversed += length;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}

function skeletonNeighbors(
  mask: Uint8Array,
  width: number,
  height: number,
  index: number,
): number[] {
  const x = index % width;
  const y = Math.floor(index / width);
  const neighbors: number[] = [];
  for (const [offsetX, offsetY] of NEIGHBOR_OFFSETS) {
    const neighborX = x + offsetX;
    const neighborY = y + offsetY;
    if (
      neighborX >= 0 &&
      neighborX < width &&
      neighborY >= 0 &&
      neighborY < height &&
      mask[neighborY * width + neighborX] !== 0
    ) {
      neighbors.push(neighborY * width + neighborX);
    }
  }
  return neighbors;
}

function transitionKey(left: number, right: number): string {
  return left < right ? `${left}:${right}` : `${right}:${left}`;
}

function polylineLength(points: readonly RasterSkeletonPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    if (start !== undefined && end !== undefined) {
      length += Math.hypot(end.x - start.x, end.y - start.y);
    }
  }
  return length;
}

function assertMaskDimensions(mask: Uint8ClampedArray, width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError("Raster skeleton dimensions must be positive integers.");
  }
  if (mask.length !== width * height) {
    throw new RangeError("Raster skeleton mask dimensions do not match its byte length.");
  }
}
