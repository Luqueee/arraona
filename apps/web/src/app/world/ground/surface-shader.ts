export const COMMON = /* glsl */ `
  uniform sampler2D uNoise;
  uniform sampler2D uSecondMap;
  uniform sampler2D uSecondNormal;
  uniform sampler2D uPhoto;
  uniform vec4 uPhotoFrame;
  /** The photograph already has the sunlight in it. */
  const float PHOTO_ALBEDO = 0.62;
  varying vec2 vGround;
  varying vec2 vPlan;
  varying vec4 vData;
  // Set by the colour block, read by the roughness and normal blocks further down.
  vec2 gSlope;
  float gRough;

  const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);

  void blendIn(inout vec3 color, sampler2D map, sampler2D normals, vec2 p, mat2 turn, float amount) {
    vec2 uv = turn * p;
    vec3 n = texture2D(normals, uv).rgb;
    color = mix(color, texture2D(map, uv).rgb, amount);
    gSlope = mix(gSlope, (n.rg * 2.0 - 1.0) * turn, amount);
    gRough = mix(gRough, n.b, amount);
  }
  void first(out vec3 color, vec2 uv) {
    vec3 n = texture2D(normalMap, uv).rgb;
    color = texture2D(map, uv).rgb;
    gSlope = n.rg * 2.0 - 1.0;
    gRough = n.b;
  }
  // One random value per paving unit that fades to the average once units shrink below a pixel.
  float unitTone(vec2 id, vec2 p) {
    return textureGrad(uNoise, (id * vec2(37.0, 57.0) + 0.5) / 256.0, dFdx(p) * 0.2, dFdy(p) * 0.2).b;
  }
  float jointLine(float position, float width) {
    float w = fwidth(position);
    float d = abs(fract(position + 0.5) - 0.5);
    return (1.0 - smoothstep(width, width + w * 1.2, d)) * clamp(width * 2.5 / max(w, 1e-5), 0.0, 1.0);
  }
`;
