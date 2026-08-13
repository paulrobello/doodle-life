declare module "cdt2d" {
  type Point = readonly [number, number];
  type Edge = readonly [number, number];

  interface TriangulationOptions {
    readonly delaunay?: boolean;
    readonly interior?: boolean;
    readonly exterior?: boolean;
    readonly infinity?: boolean;
  }

  export default function triangulate(
    points: readonly Point[],
    edges?: readonly Edge[],
    options?: TriangulationOptions,
  ): readonly (readonly [number, number, number])[];
}
