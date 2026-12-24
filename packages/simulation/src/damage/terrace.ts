import type { Fragment, PieceKind } from "./damage-kinds";

export function chairFragments(chair: PieceKind): Fragment[] {
  // Match the intact model in tools/blender/props.py.
  return [0.06, -0.09, 0.04, -0.05].map((turn, k) => {
    const yaw = (Math.PI / 2) * k + turn;
    const away = 0.66 + [0, 0.05, 0.02, 0.07][k]!;
    return { piece: chair, at: [Math.sin(yaw) * away, 0, Math.cos(yaw) * away], yaw, burst: 1.2 };
  });
}
