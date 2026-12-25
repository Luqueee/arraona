/** Decal and park colour shader snippets. */
export const DETAIL_COLORS = {
  marking: /* glsl */ `
    first(color, vPlan / 4.0);
    float grit = texture2D(uNoise, vPlan / 1.3).b;
    float crumb = texture2D(uNoise, vPlan.yx / 0.31).g;
    float edge = vData.x - abs(vGround.y);
    float soft = fwidth(vGround.y) + 0.002;
    // On signs vGround is the place in their sheet.
    float shape = texture2D(uSecondMap, vGround).r;
    if (vData.w > 4.5 && vData.w < 6.5) {
      // Four studs per 20 cm panot, or continuous ribs pointing across the street.
      vec2 pad = fract(vGround * 20.0) - 0.5;
      float d = vData.w < 5.5 ? length(pad) : abs(pad.y);
      float detail = 1.0 - smoothstep(0.008, 0.032, max(fwidth(vGround.x), soft));
      float ridge = (1.0 - smoothstep(0.18, 0.33, d)) * detail;
      float seam = max(jointLine(vGround.x * 5.0, 0.012), jointLine(vGround.y * 5.0, 0.012));
      color = vec3(0.19, 0.185, 0.17) * (0.72 + 0.36 * grit + 0.24 * mid.r);
      color *= 1.0 - 0.46 * seam + 0.25 * ridge - 0.28 * detail * (1.0 - smoothstep(0.0, 0.1, abs(d - 0.32)));
      gRough = 0.87;
      gSlope *= 0.3;
    } else if (abs(vData.w - 1.0) > 0.5) {
      bool sign = vData.w > 7.5;
      float tint = sign ? vData.w - 8.0 : vData.w;
      float lane = abs(fract(vData.y) - 0.5);
      float wheel = (1.0 - smoothstep(0.05, 0.15, abs(lane - 0.225))) * vData.z;
      float wear = 0.16 + 0.13 * wheel + 0.26 * (mid.r - 0.45) + 0.12 * (wide.g - 0.5);
      float cover = smoothstep(wear - 0.07, wear + 0.13, grit * 0.55 + crumb * 0.45);
      cover *= sign ? smoothstep(0.35, 0.65, shape - 0.08 * crumb) : smoothstep(-soft, soft, edge - 0.012 * crumb);
      float relief = clamp(dot(color, vec3(2.6)), 0.7, 1.15);
      vec3 paint = tint < 1.0 ? vec3(0.62, 0.615, 0.59) : tint < 2.5 ? vec3(0.62, 0.36, 0.035) : tint < 3.5 ? vec3(0.03, 0.13, 0.42) : vec3(0.42, 0.05, 0.035);
      color = paint * relief * mix(0.82, 1.0, grit) * (1.0 - 0.14 * wheel);
      diffuseColor.a = cover * 0.95;
      gRough = 0.72;
      gSlope *= 0.7;
    } else {
      edge = min(edge, vData.y - abs(vGround.x)) - 0.02 * (grit - 0.5);
      float inside = smoothstep(-soft, soft, edge);
      float seal = 1.0 - smoothstep(0.035, 0.05 + soft, edge);
      seal *= smoothstep(0.3, 0.45, grit + 0.2 * vData.z);
      color *= mix(0.42, 0.85, vData.z) * mix(0.85, 1.15, mid.g);
      color = mix(color, vec3(0.018), seal * 0.85);
      gRough = mix(0.9, 0.82, seal);
      diffuseColor.a = inside * mix(0.86, 0.95, seal);
    }
  `,
  cover: /* glsl */ `
    vec4 iron = texture2D(map, vGround);
    first(color, vGround);
    diffuseColor.a = iron.a;
    color *= mix(0.8, 1.15, mid.r);
  `,
  parkPlaza: /* glsl */ `
    first(color, vGround / 2.4);
    vec2 p = vGround;
    float band = 1.0 - smoothstep(0.16, 0.20, abs(mod(p.x + 2.0, 4.0) - 2.0));
    float joints = max(jointLine(p.x / 0.4, 0.009), jointLine(p.y / 0.4, 0.009));
    color = mix(vec3(0.48, 0.22, 0.17), vec3(0.67, 0.62, 0.53), band);
    color *= mix(0.83, 1.13, fine.r) * (1.0 - joints * 0.24);
    // Cycle track on the avenue side of the square.
    float line = abs(p.x - 269.0);
    float paint = min(abs(line - 1.35), mod(p.y, 2.0) < 1.0 ? line : 2.0);
    color = mix(color, vec3(0.76, 0.73, 0.65), 1.0 - smoothstep(0.034, 0.034 + fwidth(p.x), paint));
    gRough = 0.87;
  `,
  parkBlue: /* glsl */ `
    first(color, vGround / 2.4);
    color = vec3(0.035, 0.105, 0.30) * mix(0.85, 1.12, fine.r);
    gSlope *= 0.15;
    gRough = 0.76;
  `,
  parkWall: /* glsl */ `
    first(color, vGround / 2.4);
    vec2 p = vGround;
    float row = floor(p.y / 0.34);
    float stagger = (unitTone(vec2(row, 2.0), p) - 0.5) * 0.55;
    float mortar = max(jointLine(p.y / 0.34 + 0.035 * (fine.r - 0.5), 0.025),
                       jointLine((p.x + stagger) / 0.55 + 0.035 * (fine.g - 0.5), 0.025));
    float tone = unitTone(vec2(floor((p.x + stagger) / 0.55), row), p);
    color = vec3(0.43, 0.34, 0.23) * mix(0.72, 1.26, tone) * mix(0.82, 1.18, fine.r);
    color = mix(color, vec3(0.27, 0.24, 0.19), mortar * 0.65);
    gRough = 0.94;
  `,
};
