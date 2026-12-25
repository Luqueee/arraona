use arraona_geometry::group_triangles;
use base64::{engine::general_purpose::STANDARD, Engine};
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashSet},
    error::Error,
    fs,
    path::Path,
    sync::Arc,
    time::Instant,
};
use wgpu::util::DeviceExt;
use winit::{
    event::{ElementState, Event, WindowEvent},
    event_loop::EventLoop,
    keyboard::{KeyCode, PhysicalKey},
    window::WindowBuilder,
};

type Result<T, E = Box<dyn Error>> = std::result::Result<T, E>;
#[derive(Deserialize)]
struct Cell {
    version: u32,
    cell: String,
    parts: Vec<Part>,
}
#[derive(Deserialize)]
struct Part {
    material: String,
    positions: String,
    normals: String,
    indices: String,
}
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Vertex {
    position: [f32; 3],
    normal: [f32; 3],
    color: [f32; 3],
}
struct Mesh {
    vertices: Vec<Vertex>,
    indices: Vec<u32>,
    min: Vec3,
    max: Vec3,
}

fn color(material: &str) -> Result<[f32; 3]> {
    Ok(match material {
        "asphalt" => [0.19, 0.19, 0.18],
        "panot" => [0.55, 0.53, 0.49],
        "stone" => [0.58, 0.56, 0.52],
        "cobble" => [0.39, 0.38, 0.36],
        "concrete" => [0.55, 0.55, 0.52],
        "soil" => [0.38, 0.32, 0.24],
        "grass" => [0.25, 0.38, 0.19],
        "kerb" | "parkWall" => [0.42, 0.41, 0.39],
        "parkPlaza" => [0.49, 0.47, 0.42],
        "parkBlue" => [0.08, 0.24, 0.47],
        "apron" => [0.23, 0.25, 0.19],
        "marking" => [0.87, 0.86, 0.78],
        "cover" => [0.11, 0.12, 0.12],
        _ => return Err(format!("Unknown surface material: {material}").into()),
    })
}
fn read_cell(path: &Path) -> Result<Mesh> {
    let cell: Cell = serde_json::from_slice(&fs::read(path)?)?;
    if cell.version != 1 {
        return Err("Unsupported cell export version".into());
    }
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let mut bounds = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
    let mut materials = BTreeMap::<String, usize>::new();
    for part in cell.parts {
        let position_bytes = STANDARD.decode(part.positions)?;
        let normal_bytes = STANDARD.decode(part.normals)?;
        let index_bytes = STANDARD.decode(part.indices)?;
        if position_bytes.len() % 12 != 0
            || normal_bytes.len() != position_bytes.len() / 12 * 8
            || index_bytes.len() % 12 != 0
        {
            return Err("Invalid mesh buffer lengths".into());
        }
        let positions: Vec<f32> = position_bytes
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
            .collect();
        let local_indices: Vec<u32> = index_bytes
            .chunks_exact(4)
            .map(|v| u32::from_le_bytes(v.try_into().unwrap()))
            .collect();
        let groups = group_triangles(&positions, &local_indices, 256)
            .map_err(|e| format!("Geometry kernel: {e:?}"))?;
        for group in &groups {
            for &index in &local_indices
                [group.first_index as usize..(group.first_index + group.index_count) as usize]
            {
                for axis in 0..3 {
                    let value = positions[index as usize * 3 + axis];
                    if value < group.min[axis] || value > group.max[axis] {
                        return Err("Shared geometry bounds do not contain a vertex".into());
                    }
                }
            }
        }
        let base = u32::try_from(vertices.len())?;
        let tint = color(&part.material)?;
        *materials.entry(part.material).or_default() += local_indices.len() / 3;
        for (p, n) in positions.chunks_exact(3).zip(normal_bytes.chunks_exact(8)) {
            let position = Vec3::new(p[0], p[1], p[2]);
            if !position.is_finite() {
                return Err("Non-finite position".into());
            }
            bounds.0 = bounds.0.min(position);
            bounds.1 = bounds.1.max(position);
            let component = |i| i16::from_le_bytes([n[i], n[i + 1]]) as f32 / 32767.0;
            vertices.push(Vertex {
                position: position.to_array(),
                normal: [component(0), component(2), component(4)],
                color: tint,
            });
        }
        for index in local_indices {
            indices.push(base.checked_add(index).ok_or("Index overflow")?);
        }
    }
    if indices.is_empty() {
        return Err("Cell has no ground triangles".into());
    }
    eprintln!("PARTIAL ground-only scene: cell {}, bounds {:?} .. {:?}, material triangle counts {:?}; flat approximate colors, not web materials", cell.cell, bounds.0, bounds.1, materials);
    Ok(Mesh {
        vertices,
        indices,
        min: bounds.0,
        max: bounds.1,
    })
}
struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    vertex: wgpu::Buffer,
    index: wgpu::Buffer,
    count: u32,
    camera: wgpu::Buffer,
    bind: wgpu::BindGroup,
}
impl Renderer {
    async fn new(
        adapter: &wgpu::Adapter,
        format: wgpu::TextureFormat,
        mesh: &Mesh,
    ) -> Result<Self> {
        let (device, queue) = adapter
            .request_device(
                &wgpu::DeviceDescriptor {
                    label: Some("desktop"),
                    required_features: wgpu::Features::empty(),
                    required_limits: wgpu::Limits::default(),
                },
                None,
            )
            .await?;
        let vertex = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ground vertices"),
            contents: bytemuck::cast_slice(&mesh.vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let index = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ground indices"),
            contents: bytemuck::cast_slice(&mesh.indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        let camera = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("camera"),
            size: 64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: camera.as_entire_binding(),
            }],
        });
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("portable ground shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("ground.wgsl").into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[&layout],
            push_constant_ranges: &[],
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("ground"), layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &shader, entry_point: "vs_main", buffers: &[wgpu::VertexBufferLayout { array_stride: std::mem::size_of::<Vertex>() as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x3] }] },
            fragment: Some(wgpu::FragmentState { module: &shader, entry_point: "fs_main", targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })] }),
            primitive: wgpu::PrimitiveState { cull_mode: None, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState { format: wgpu::TextureFormat::Depth32Float, depth_write_enabled: true, depth_compare: wgpu::CompareFunction::Less, stencil: Default::default(), bias: Default::default() }),
            multisample: Default::default(), multiview: None,
        });
        Ok(Self {
            device,
            queue,
            pipeline,
            vertex,
            index,
            count: u32::try_from(mesh.indices.len())?,
            camera,
            bind,
        })
    }
    fn render(
        &self,
        view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        position: Vec3,
        yaw: f32,
        pitch: f32,
        encoder: &mut wgpu::CommandEncoder,
    ) {
        let forward = Vec3::new(
            yaw.sin() * pitch.cos(),
            pitch.sin(),
            -yaw.cos() * pitch.cos(),
        );
        let matrix = Mat4::perspective_rh(
            60_f32.to_radians(),
            width as f32 / height as f32,
            0.1,
            4000.0,
        ) * Mat4::look_to_rh(position, forward, Vec3::Y);
        self.queue.write_buffer(
            &self.camera,
            0,
            bytemuck::cast_slice(&matrix.to_cols_array()),
        );
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("ground"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.38,
                        g: 0.55,
                        b: 0.7,
                        a: 1.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Discard,
                }),
                stencil_ops: None,
            }),
            occlusion_query_set: None,
            timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.bind, &[]);
        pass.set_vertex_buffer(0, self.vertex.slice(..));
        pass.set_index_buffer(self.index.slice(..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..self.count, 0, 0..1);
    }
}
fn depth_view(device: &wgpu::Device, width: u32, height: u32) -> wgpu::TextureView {
    device
        .create_texture(&wgpu::TextureDescriptor {
            label: Some("depth"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        })
        .create_view(&Default::default())
}
fn instance() -> wgpu::Instance {
    let backends = if cfg!(target_os = "macos") {
        wgpu::Backends::METAL
    } else {
        wgpu::Backends::PRIMARY
    };
    wgpu::Instance::new(wgpu::InstanceDescriptor {
        backends,
        ..Default::default()
    })
}
fn initial_camera(mesh: &Mesh) -> (Vec3, f32, f32) {
    (
        Vec3::new(
            (mesh.min.x + mesh.max.x) * 0.5,
            mesh.max.y + 250.0,
            mesh.max.z + 180.0,
        ),
        0.0,
        -0.65,
    )
}
fn offscreen(mesh: &Mesh, output: &Path) -> Result<()> {
    const WIDTH: u32 = 1280;
    const HEIGHT: u32 = 720;
    let instance = instance();
    let adapter =
        pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions::default()))
            .ok_or("No GPU adapter")?;
    eprintln!("Adapter: {:?}", adapter.get_info());
    let format = wgpu::TextureFormat::Rgba8UnormSrgb;
    let renderer = pollster::block_on(Renderer::new(&adapter, format, mesh))?;
    let texture = renderer.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("offscreen"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let buffer = renderer.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("readback"),
        size: (WIDTH * HEIGHT * 4) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = renderer.device.create_command_encoder(&Default::default());
    let (pos, yaw, pitch) = initial_camera(mesh);
    renderer.render(
        &texture.create_view(&Default::default()),
        &depth_view(&renderer.device, WIDTH, HEIGHT),
        WIDTH,
        HEIGHT,
        pos,
        yaw,
        pitch,
        &mut encoder,
    );
    encoder.copy_texture_to_buffer(
        texture.as_image_copy(),
        wgpu::ImageCopyBuffer {
            buffer: &buffer,
            layout: wgpu::ImageDataLayout {
                offset: 0,
                bytes_per_row: Some(WIDTH * 4),
                rows_per_image: Some(HEIGHT),
            },
        },
        wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
    );
    renderer.queue.submit(Some(encoder.finish()));
    let slice = buffer.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |result| {
        let _ = tx.send(result);
    });
    renderer.device.poll(wgpu::Maintain::Wait);
    rx.recv()??;
    let data = slice.get_mapped_range();
    let mut png = png::Encoder::new(fs::File::create(output)?, WIDTH, HEIGHT);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    png.write_header()?.write_image_data(&data)?;
    drop(data);
    buffer.unmap();
    eprintln!("Saved partial ground capture to {}", output.display());
    Ok(())
}
fn interactive(mesh: Mesh) -> Result<()> {
    let event_loop = EventLoop::new()?;
    let window = Arc::new(
        WindowBuilder::new()
            .with_title("Arraona — partial native ground | WASD move, arrows look, QE vertical")
            .build(&event_loop)?,
    );
    let instance = instance();
    let surface = instance.create_surface(window.clone())?;
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        compatible_surface: Some(&surface),
        ..Default::default()
    }))
    .ok_or("No compatible GPU adapter")?;
    eprintln!("Adapter: {:?}", adapter.get_info());
    let caps = surface.get_capabilities(&adapter);
    let format = caps
        .formats
        .iter()
        .copied()
        .find(|f| f.is_srgb())
        .unwrap_or(caps.formats[0]);
    let renderer = pollster::block_on(Renderer::new(&adapter, format, &mesh))?;
    let size = window.inner_size();
    let mut config = surface
        .get_default_config(&adapter, size.width.max(1), size.height.max(1))
        .ok_or("Surface unavailable")?;
    config.format = format;
    surface.configure(&renderer.device, &config);
    let mut depth = depth_view(&renderer.device, config.width, config.height);
    let (mut position, mut yaw, mut pitch) = initial_camera(&mesh);
    let mut keys = HashSet::new();
    let mut last = Instant::now();
    event_loop.run(move |event, target| match event {
        Event::WindowEvent { event, .. } => match event {
            WindowEvent::CloseRequested => target.exit(),
            WindowEvent::Resized(size) if size.width > 0 && size.height > 0 => {
                config.width = size.width;
                config.height = size.height;
                surface.configure(&renderer.device, &config);
                depth = depth_view(&renderer.device, config.width, config.height);
            }
            WindowEvent::KeyboardInput { event, .. } => {
                if let PhysicalKey::Code(key) = event.physical_key {
                    if event.state == ElementState::Pressed {
                        keys.insert(key);
                    } else {
                        keys.remove(&key);
                    }
                }
            }
            WindowEvent::Focused(false) => keys.clear(),
            WindowEvent::RedrawRequested => {
                let dt = last.elapsed().as_secs_f32().min(0.1);
                last = Instant::now();
                let pressed = |key| if keys.contains(&key) { 1.0 } else { 0.0 };
                yaw += (pressed(KeyCode::ArrowRight) - pressed(KeyCode::ArrowLeft)) * dt;
                pitch = (pitch + (pressed(KeyCode::ArrowUp) - pressed(KeyCode::ArrowDown)) * dt)
                    .clamp(-1.5, 1.5);
                let forward = Vec3::new(yaw.sin(), 0.0, -yaw.cos());
                let right = Vec3::new(yaw.cos(), 0.0, yaw.sin());
                position += (forward * (pressed(KeyCode::KeyW) - pressed(KeyCode::KeyS))
                    + right * (pressed(KeyCode::KeyD) - pressed(KeyCode::KeyA))
                    + Vec3::Y * (pressed(KeyCode::KeyE) - pressed(KeyCode::KeyQ)))
                    * dt
                    * 100.0;
                match surface.get_current_texture() {
                    Ok(frame) => {
                        let mut encoder =
                            renderer.device.create_command_encoder(&Default::default());
                        renderer.render(
                            &frame.texture.create_view(&Default::default()),
                            &depth,
                            config.width,
                            config.height,
                            position,
                            yaw,
                            pitch,
                            &mut encoder,
                        );
                        renderer.queue.submit(Some(encoder.finish()));
                        frame.present();
                    }
                    Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                        surface.configure(&renderer.device, &config)
                    }
                    Err(wgpu::SurfaceError::OutOfMemory) => target.exit(),
                    Err(wgpu::SurfaceError::Timeout) => {}
                }
            }
            _ => {}
        },
        Event::AboutToWait => window.request_redraw(),
        _ => {}
    })?;
    Ok(())
}
fn main() -> Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.is_empty()
        || args.len() > 3
        || (args.len() > 1 && (args.len() != 3 || args[1] != "--offscreen"))
    {
        return Err("Usage: arraona-desktop <export.json> [--offscreen <capture.png>]".into());
    }
    let mesh = read_cell(Path::new(&args[0]))?;
    if args.len() == 3 {
        offscreen(&mesh, Path::new(&args[2]))
    } else {
        interactive(mesh)
    }
}
