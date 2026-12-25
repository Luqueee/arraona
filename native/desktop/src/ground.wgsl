struct Camera { view_projection: mat4x4<f32> };
@group(0) @binding(0) var<uniform> camera: Camera;
struct Input {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
};
struct Output {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) color: vec3<f32>,
};
@vertex fn vs_main(input: Input) -> Output {
  var output: Output;
  output.position = camera.view_projection * vec4<f32>(input.position, 1.0);
  output.normal = input.normal;
  output.color = input.color;
  return output;
}
@fragment fn fs_main(input: Output) -> @location(0) vec4<f32> {
  let light = 0.4 + 0.6 * max(dot(normalize(input.normal), normalize(vec3<f32>(0.4, 1.0, 0.2))), 0.0);
  return vec4<f32>(input.color * light, 1.0);
}
