/** Surface colour shader snippets. */
export const SURFACE_COLORS = {
  asphalt: /* glsl */ `
    first(color, vGround / 4.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 5.3 + 0.37, TURN, swap);
    // Older stretches have lost their binder and cracked.
    float aged = smoothstep(0.54, 0.68, wide.r * 0.6 + mid.r * 0.4 + (fine.b - 0.5) * 0.12);
    blendIn(color, uSecondMap, uSecondNormal, vGround / 3.0, transpose(TURN), aged * 0.85);
    color *= mix(0.74, 1.24, wide.g) * mix(0.9, 1.1, fine.r);
    float lane = abs(fract(vData.x) - 0.5);
    float streaks = 0.55 + 0.9 * texture2D(uNoise, vPlan / 9.0).r;
    float wheel = (1.0 - smoothstep(0.05, 0.15, abs(lane - 0.225))) * vData.y * streaks;
    float drip = (1.0 - smoothstep(0.0, 0.11, lane)) * vData.y * smoothstep(0.4, 0.8, mid.r + fine.g * 0.3);
    // Traffic polishes the aggregate and deposits warmer rubber and oil in the wheel paths.
    color *= 1.0 - 0.3 * wheel - 0.22 * drip;
    color *= mix(vec3(1.0), vec3(0.96, 0.95, 0.92), wheel * 0.45 + drip * 0.3);
    float exposed = smoothstep(0.12, 0.42, length(gSlope));
    gRough = clamp(gRough * 0.25 + 0.72 + 0.035 * exposed - 0.07 * wheel - 0.08 * drip, 0.0, 1.0);
    gSlope *= 1.0 - 0.3 * wheel;
  `,
  panot: /* glsl */ `
    first(color, vGround / 2.0);
    vec2 forecourt = vPlan - vec2(235.27, -941.02);
    if (abs(dot(forecourt, vec2(.866, .5))) < 21. && abs(dot(forecourt, vec2(.5, -.866)) - 3.) < 5.)
      color *= vec3(1.33, .77, .63);
    if (abs(vPlan.y + 713.) < 41. && abs(vPlan.x + 741. - .095 * (vPlan.y + 713.)) < 6.)
      color *= vec3(1.31, .76, .58);
    vec2 unit = floor(vGround / 0.2);
    float tone = unitTone(unit, vGround);
    color *= mix(0.84, 1.16, tone) * mix(0.8, 1.16, mid.r) * mix(0.88, 1.1, wide.g);
    // A few replaced tiles are still pale.
    color *= 1.0 + 0.22 * smoothstep(0.74, 0.78, tone) * step(0.5, wide.r);
    // Dirt collects in the joints rather than uniformly over the raised tile faces.
    float joint = max(jointLine(vGround.x / 0.2, 0.012), jointLine(vGround.y / 0.2, 0.012));
    color *= 1.0 - joint * mix(0.1, 0.24, mid.g);
    // Spilled drinks, then trodden chewing gum.
    float stain = smoothstep(0.62, 0.78, fine.r * 0.55 + mid.g * 0.45);
    color *= mix(vec3(1.0), vec3(0.68, 0.66, 0.63), stain);
    vec2 cell = floor(vPlan / 0.45);
    vec2 random = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
    float gum = length(vPlan / 0.45 - cell - 0.2 - 0.6 * random) * 0.45;
    float gumSize = 0.008 + 0.014 * random.x;
    float blur = fwidth(vPlan.x) + fwidth(vPlan.y);
    gum = (1.0 - smoothstep(gumSize, gumSize + 0.004 + blur, gum)) * step(0.62, random.y) * (1.0 - smoothstep(0.01, 0.03, blur));
    color *= 1.0 - 0.45 * gum;
    gRough = clamp(gRough - 0.12 * stain + 0.05 * joint, 0.0, 1.0);
  `,
  stone: /* glsl */ `
    first(color, vGround / 2.4);
    // Passeig de la Plaça Major, west of the service lane. Only pedestrian stone reaches this block.
    const mat2 paving = mat2(1.0, 0.065, -0.065, 1.0);
    const vec2 size = vec2(0.6, 0.4);
    vec2 grid = paving * vPlan;
    vec2 footprint = fwidth(grid);
    bool passeig = vPlan.y >= 5.0 && vPlan.y < 154.0 && grid.x >= 143.0 && grid.x < 170.0;
    if (passeig) {
      // Signed distance to the joint in metres. Widen subpixel bevels but reduce their contrast.
      vec2 cell = grid / size;
      vec2 offset = (fract(cell + 0.5) - 0.5) * size;
      vec2 width = 0.006 + 0.5 * footprint;
      vec2 t = clamp(offset / width, -1.0, 1.0);
      vec2 groove = (1.0 - t * t) * (0.006 / width);
      float joint = max(groove.x, groove.y);
      float slab = unitTone(floor(cell), grid);
      float detail = 1.0 - smoothstep(0.08, 0.4, max(footprint.x, footprint.y));
      color = vec3(0.46, 0.455, 0.445) * (1.0 + 0.22 * (slab - 0.5) * detail);
      color *= mix(0.86, 1.12, fine.r) * (1.0 - 0.50 * joint);
      // The bevel faces into the joint. Replace the staggered stone normal, not just its colour.
      gSlope = (-0.65 * t * groove) * paving + (fine.gb - 0.5) * 0.045;
      gRough = 0.84 + 0.1 * joint;
    } else {
      float row = floor(vGround.y / 0.4);
      vec2 unit = vec2(floor((vGround.x + mod(row + 1.0, 2.0) * 0.3) / 0.6), row);
      float tone = unitTone(unit, vGround * 0.4);
      color *= mix(0.78, 1.22, tone) * mix(0.84, 1.12, mid.r) * mix(0.9, 1.08, wide.g);
      float stain = smoothstep(0.62, 0.8, fine.r * 0.5 + mid.g * 0.5);
      color *= mix(vec3(1.0), vec3(0.74, 0.72, 0.68), stain);
      gRough = clamp(gRough - 0.1 * stain, 0.0, 1.0);
    }
  `,
  cobble: /* glsl */ `
    first(color, vGround / 2.02);
    color *= mix(0.72, 1.3, mid.r) * mix(0.85, 1.12, fine.g) * mix(0.9, 1.1, wide.g);
  `,
  concrete: /* glsl */ `
    first(color, vGround / 3.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.3);
    blendIn(color, map, normalMap, vGround / 4.1 + 0.37, TURN, swap);
    color *= mix(0.7, 1.22, mid.r) * mix(0.84, 1.12, fine.r) * mix(0.88, 1.1, wide.g);
    float joint = max(jointLine(vGround.x / 3.0, 0.0012), jointLine(vGround.y / 3.0, 0.0012));
    color *= 1.0 - 0.6 * joint;
    float stain = smoothstep(0.6, 0.8, fine.g * 0.45 + mid.b * 0.25 + wide.r * 0.3);
    color *= mix(vec3(1.0), vec3(0.74, 0.71, 0.67), stain);
    gRough = clamp(gRough * 0.3 + 0.62, 0.0, 1.0);
  `,
  soil: /* glsl */ `
    first(color, vGround / 2.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 2.9 + 0.37, TURN, swap);
    color *= mix(0.76, 1.2, mid.r) * mix(0.88, 1.1, fine.r);
    // Leaf litter and damp patches.
    color = mix(color, color * vec3(0.7, 0.72, 0.68), smoothstep(0.55, 0.75, fine.g * 0.5 + wide.r * 0.5));
    gRough = clamp(gRough * 0.3 + 0.7, 0.0, 1.0);
  `,
  grass: /* glsl */ `
    first(color, vGround / 2.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 2.7 + 0.37, TURN, swap);
    color *= mix(0.72, 1.3, mid.r) * mix(0.85, 1.15, fine.r);
    // Lawns here dry out in patches.
    float dry = smoothstep(0.48, 0.74, mid.b * 0.35 + wide.r * 0.65);
    color = mix(color, vec3(dot(color, vec3(0.4, 0.5, 0.1))) * vec3(1.55, 1.25, 0.62), dry * 0.75);
    // Dry blades scatter light more diffusely than the darker, fresher patches.
    gRough = clamp(gRough * 0.25 + 0.72 + 0.045 * dry, 0.0, 1.0);
  `,
  kerb: /* glsl */ `
    first(color, vGround);
    float stone = floor(vGround.x);
    float tone = texture2D(uNoise, vec2(stone * 0.377, 0.31 + floor(vPlan.x / 40.0) * 0.17)).b;
    color *= mix(0.78, 1.2, tone) * mix(0.85, 1.1, mid.r);
    color *= 1.0 - 0.7 * jointLine(vGround.x, 0.004);
    // Tyres and splashes darken the face, most of all at the foot.
    float face = smoothstep(0.16, 0.18, vGround.y);
    color *= mix(1.0, 1.0 - 0.28 * smoothstep(0.21, 0.31, vGround.y + fine.r * 0.06), face);
    gRough = clamp(gRough, 0.0, 1.0);
  `,
  apron: /* glsl */ `
    // Land out of reach: the photograph from the air, which gives way to soil where one comes close to it.
    first(color, vGround / 6.0);
    float swap = smoothstep(0.42, 0.58, mid.g);
    blendIn(color, map, normalMap, vGround / 9.1 + 0.37, TURN, swap);
    float near = 1.0 - smoothstep(20.0, 160.0, length(vViewPosition));
    color = mix(vec3(dot(color, vec3(0.333))), color, 0.5) * mix(0.65, 1.1, wide.g) * mix(0.75, 1.15, mid.r);
    vec2 seen = (vPlan - uPhotoFrame.xy) / uPhotoFrame.zw;
    vec3 photo = texture2D(uPhoto, vec2(seen.x, 1.0 - seen.y)).rgb * PHOTO_ALBEDO;
    color = mix(photo, color, near * 0.75);
    gSlope *= 0.6 * near;
    gRough = 0.95;
  `,
};
