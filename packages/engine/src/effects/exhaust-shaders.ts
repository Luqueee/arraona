export const vertexShader = /* glsl */ `
  attribute vec4 origin; // where, and when it was born
  attribute vec4 aim; // axis times length, or velocity; and its life
  attribute vec4 trait; // kind, radius, strength, seed
  uniform float time;
  uniform vec3 eye; // in the car's frame
  varying vec3 at;
  varying vec3 from;
  flat varying vec3 side;
  flat varying vec3 above;
  flat varying vec3 along;
  flat varying vec3 start;
  flat varying vec4 look; // kind, age, strength, seed
  void main() {
    float age = (time - origin.w) / aim.w;
    look = vec4(trait.x, age, trait.z, trait.w);
    at = from = vec3(0.0);
    start = origin.xyz;
    side = above = along = vec3(0.0);
    if (age < 0.0 || age >= 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec3 p;
    float size = trait.y;
    // How much nearer than it is the depth test takes it to be.
    float bias = 0.0;
    if (trait.x < 0.5) {
      float grown = length(aim.xyz) * mix(0.6, 1.0, smoothstep(0.0, 0.25, age)) * (1.0 - 0.25 * age);
      vec3 axis = normalize(aim.xyz);
      vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), axis));
      vec3 v = cross(axis, u);
      p = start + u * position.x * 2.0 * size + v * position.y * 2.0 * size + axis * (position.z + 0.5) * grown;
      side = u / size;
      above = v / size;
      along = axis / grown;
      at = p;
      from = eye;
    } else {
      at = vec3(position.xy * 2.0, 0.0);
      if (trait.x < 1.5) {
        p = vec3(start.x + position.x * 2.0 * size, 0.025, start.z - position.y * 2.0 * size);
        // Kerbs and slopes rise above the plane the car stands on.
        bias = 0.45;
      } else if (trait.x < 2.5) {
        p = start + vec3(position.xy * 2.0 * size, 0.0);
        // It stands for light on the bodywork, so it must not show as a disc from the side.
        float facing = normalize(eye - start).z;
        look.z *= facing * facing;
      } else {
        float t = age * aim.w;
        vec3 velocity = aim.xyz + vec3(0.0, -9.8 * t, 0.0);
        vec3 middle = start + aim.xyz * t + vec3(0.0, -4.9 * t * t, 0.0);
        middle.y = max(middle.y, 0.02);
        vec3 axis = normalize(velocity);
        vec3 across = normalize(cross(axis, eye - middle));
        p = middle + across * position.x * 2.0 * size + axis * position.y * (0.02 + 0.014 * length(velocity));
      }
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    if (bias > 0.0) {
      vec4 nearer = projectionMatrix * modelViewMatrix * vec4(p + bias * normalize(eye - p), 1.0);
      gl_Position.z = nearer.z / nearer.w * gl_Position.w;
    }
  }`;

export const fragmentShader = /* glsl */ `
  uniform float flame;
  uniform float glow;
  varying vec3 at;
  varying vec3 from;
  flat varying vec3 side;
  flat varying vec3 above;
  flat varying vec3 along;
  flat varying vec3 start;
  flat varying vec4 look;

  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1130, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(i), hash(i + o.yxx), f.x), mix(hash(i + o.xyx), hash(i + o.yyx), f.x), f.y),
      mix(mix(hash(i + o.xxy), hash(i + o.yxy), f.x), mix(hash(i + o.xyy), hash(i + o.yyy), f.x), f.y),
      f.z);
  }

  // The jet is a small volume, so it holds up from behind, along its axis, as well as from the side.
  vec3 jet() {
    vec3 ray = normalize(at - from);
    // In the frame of the jet: across from -1 to 1, along from 0 at the outlet to 1 at the tip.
    vec3 o = from - start;
    vec3 a = vec3(dot(o, side), dot(o, above), dot(o, along));
    vec3 d = vec3(dot(ray, side), dot(ray, above), dot(ray, along));
    d += vec3(equal(d, vec3(0.0))) * 1e-5;
    vec3 t0 = (vec3(-1.0, -1.0, 0.0) - a) / d;
    vec3 t1 = (vec3(1.0) - a) / d;
    vec3 low = min(t0, t1);
    vec3 high = max(t0, t1);
    float near = max(max(low.x, low.y), max(low.z, 0.0));
    float far = min(high.x, min(high.y, high.z));
    if (far <= near) return vec3(0.0);
    const int STEPS = 12;
    float stride = (far - near) / float(STEPS);
    float t = near + stride * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float age = look.y;
    vec3 light = vec3(0.0);
    for (int i = 0; i < STEPS; i++, t += stride) {
      vec3 p = a + d * t;
      float s = p.z;
      // Eddies run outwards and roll as the jet dies.
      vec3 q = vec3(p.xy * 1.5, s * 3.2 - age * 5.0) + look.w * vec3(17.0, 31.0, 53.0);
      float eddies = noise(q) * 0.65 + noise(q * 2.7 + 9.0) * 0.35;
      float r = length(p.xy);
      float width = mix(0.2, 0.8, smoothstep(0.0, 0.55, s)) * (1.0 - 0.7 * smoothstep(0.55, 1.0, s));
      float density = smoothstep(0.0, 0.45, width - r + (eddies - 0.55) * (0.3 + 1.3 * s));
      density *= 1.0 - smoothstep(0.4, 0.95, s + (0.5 - eddies) * 1.1 + 0.35 * age);
      density *= smoothstep(0.0, 0.07, from.y + ray.y * t);
      // Thin parts have cooled down: they are red, and the thick middle yellow.
      float heat = s + 0.3 * r + 0.3 * age + 0.5 * (0.5 - eddies);
      vec3 tint = mix(vec3(0.45, 0.8, 2.1), vec3(1.7, 0.42, 0.03), smoothstep(0.1, 0.36, heat));
      tint = mix(tint, vec3(0.75, 0.09, 0.004), smoothstep(0.45, 0.95, heat));
      light += tint * density * density * (1.0 + 2.4 * smoothstep(0.4, 0.0, s));
    }
    return light * stride * 11.0 * flame * (0.45 + 0.75 * look.z) * pow(1.0 - age, 1.3);
  }

  void main() {
    vec3 light;
    float fade = 1.0 - look.y;
    if (look.x < 0.5) light = jet();
    else if (look.x < 2.5) {
      float edge = max(0.0, 1.0 - dot(at.xy, at.xy));
      light = vec3(1.0, 0.33, 0.05) * glow * look.z * edge * edge * edge * edge * fade;
    } else {
      float edge = (1.0 - at.x * at.x) * (1.0 - at.y * at.y);
      light = mix(vec3(1.0, 0.2, 0.03), vec3(1.0, 0.7, 0.3), fade) * flame * 0.8 * edge * fade;
    }
    gl_FragColor = vec4(light, 1.0);
  }`;
