/** Positive palette values describe untextured trim; negative values select image maps. */
export const GRAIN: Record<string, number> = {
  cabin: 0.14,
  dash: 0.22,
  leather: 0.32,
  fabric: 0.5,
  fabric_light: 0.5,
  headliner: 0.5,
  carpet: 0.7,
};

// Model-space coordinates keep the pattern fixed on moving controls, including meshes without UV islands.
export const SURFACE_DETAIL = `#include <normal_fragment_maps>
float finish = vFinish.y;
vec3 cell = vSpot * (finish > 0.8 ? 170.0 : finish > 0.4 ? 315.0 : 440.0);
float detail = 1.0 - smoothstep(0.35, 1.25, length(fwidth(cell)));
if (finish > 0.0 && detail > 0.0) {
  vec3 relief = grainAt(cell);
  if (finish > 0.4 && (finish < 0.6 || finish > 0.8)) {
    // Crossing strands on the seat back and cushion, with a diagonal twill on carbon panels.
    vec2 weave = vec2(cell.x + cell.z * 0.35, cell.y - cell.z);
    if (finish > 0.8) weave.x += weave.y * 0.5;
    vec2 strand = sin(weave * 3.141593);
    float thread = strand.x * strand.y;
    relief = mix(relief, vec3(strand, thread) * 0.35, 0.7);
    diffuseColor.rgb *= 1.0 + detail * thread * (finish > 0.8 ? 0.32 : 0.18);
  }
  float strength = detail * finish;
  roughnessFactor = clamp(roughnessFactor + strength * relief.y * 0.38, 0.0, 1.0);
  diffuseColor.rgb *= 1.0 + strength * relief.z * 0.55;
  normal = normalize(normal + relief * strength);
}`;
