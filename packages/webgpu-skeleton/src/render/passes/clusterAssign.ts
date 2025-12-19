export const CLUSTER_X = 32;
export const CLUSTER_Y = 18;
export const CLUSTER_Z = 48;
export const MAX_LIGHTS_PER_CLUSTER = 128;

const shader = /* wgsl */ `
const CLUSTER_X : u32 = ${CLUSTER_X}u;
const CLUSTER_Y : u32 = ${CLUSTER_Y}u;
const CLUSTER_Z : u32 = ${CLUSTER_Z}u;
const CLUSTER_COUNT : u32 = CLUSTER_X * CLUSTER_Y * CLUSTER_Z;
const MAX_LIGHTS_PER_CLUSTER : u32 = ${MAX_LIGHTS_PER_CLUSTER}u;
const CLUSTER_DATA_MAX : u32 = CLUSTER_COUNT * MAX_LIGHTS_PER_CLUSTER;

struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
    cameraPos : vec4<f32>,
    prevViewProj : mat4x4<f32>,
    invViewProj : mat4x4<f32>,
    deviceDepthToView : vec4<f32>, // x=B, y=A; viewDepth = A/(deviceDepth + B)
};

struct PointLight {
    position_range : vec4<f32>, // xyz + range
    color_intensity : vec4<f32>, // rgb + intensity
};

struct ClusterMeta {
    count : u32,
    offset : u32,
};

struct ClusterData {
    offset : atomic<u32>,
    data : array<u32>,
};

@group(0) @binding(0) var<uniform> camera : Camera;
@group(0) @binding(1) var<uniform> clusterParams : vec4<f32>; // xyz=cluster params, w=pointLightCount
@group(0) @binding(2) var<storage, read> pointLights : array<PointLight>;
@group(0) @binding(3) var<storage, read_write> clusterLookup : array<ClusterMeta>;
@group(0) @binding(4) var<storage, read_write> clusterData : ClusterData;

fn unproject(ndc: vec3<f32>) -> vec3<f32> {
    let world = camera.invViewProj * vec4<f32>(ndc, 1.0);
    return world.xyz / world.w;
}

fn full_frustum_corners() -> array<vec3<f32>, 8> {
    // 约定：z0=near(device=1.0), z1=far(device=0.0)（reverse-Z）
    let z0 = 1.0;
    let z1 = 0.0;
    let x0 = -1.0;
    let x1 =  1.0;
    let y0 =  1.0;
    let y1 = -1.0;

    var c : array<vec3<f32>, 8>;
    c[0] = unproject(vec3<f32>(x0, y0, z0));
    c[1] = unproject(vec3<f32>(x0, y0, z1));
    c[2] = unproject(vec3<f32>(x0, y1, z0));
    c[3] = unproject(vec3<f32>(x0, y1, z1));
    c[4] = unproject(vec3<f32>(x1, y0, z0));
    c[5] = unproject(vec3<f32>(x1, y0, z1));
    c[6] = unproject(vec3<f32>(x1, y1, z0));
    c[7] = unproject(vec3<f32>(x1, y1, z1));
    return c;
}

fn trilerp(
    p000: vec3<f32>, p001: vec3<f32>, p010: vec3<f32>, p011: vec3<f32>,
    p100: vec3<f32>, p101: vec3<f32>, p110: vec3<f32>, p111: vec3<f32>,
    u: f32, v: f32, r: f32
) -> vec3<f32> {
    let u0 = 1.0 - u;
    let v0 = 1.0 - v;
    let r0 = 1.0 - r;

    let m000 = u0 * v0 * r0;
    let m001 = u0 * v0 * r;
    let m010 = u0 * v * r0;
    let m011 = u0 * v * r;

    let m100 = u * v0 * r0;
    let m101 = u * v0 * r;
    let m110 = u * v * r0;
    let m111 = u * v * r;

    return p000 * m000 + p001 * m001 + p010 * m010 + p011 * m011 +
           p100 * m100 + p101 * m101 + p110 * m110 + p111 * m111;
}

fn slice_corners(
    corners: array<vec3<f32>, 8>,
    minv: vec3<f32>,
    maxv: vec3<f32>,
) -> array<vec3<f32>, 8> {
    let p000 = corners[0];
    let p001 = corners[1];
    let p010 = corners[2];
    let p011 = corners[3];
    let p100 = corners[4];
    let p101 = corners[5];
    let p110 = corners[6];
    let p111 = corners[7];

    var out : array<vec3<f32>, 8>;
    for (var ix: u32 = 0u; ix <= 1u; ix++) {
        let u = select(minv.x, maxv.x, ix == 1u);
        for (var iy: u32 = 0u; iy <= 1u; iy++) {
            let v = select(minv.y, maxv.y, iy == 1u);
            for (var iz: u32 = 0u; iz <= 1u; iz++) {
                let r = select(minv.z, maxv.z, iz == 1u);
                let idx = ix * 4u + iy * 2u + iz;
                out[idx] = trilerp(p000,p001,p010,p011,p100,p101,p110,p111, u, v, r);
            }
        }
    }
    return out;
}

fn compute_triangle_face_normal(v0: vec3<f32>, v1: vec3<f32>, v2: vec3<f32>) -> vec3<f32> {
    let e0 = v2 - v1;
    let e1 = v0 - v1;
    return normalize(cross(e0, e1));
}

fn plane_from_normal_and_point(normal: vec3<f32>, p: vec3<f32>) -> vec4<f32> {
    let d = -dot(p, normal);
    return vec4<f32>(normal, d);
}

fn plane_from_triangle(a: vec3<f32>, b: vec3<f32>, c: vec3<f32>) -> vec4<f32> {
    let n = compute_triangle_face_normal(a, b, c);
    return plane_from_normal_and_point(n, a);
}

fn frustum_from_corners(corners: array<vec3<f32>, 8>) -> array<vec4<f32>, 6> {
    var result = array<vec4<f32>, 6>();
    // x planes
    result[0] = plane_from_triangle(corners[0], corners[2], corners[3]);
    result[1] = plane_from_triangle(corners[7], corners[6], corners[4]);
    // y planes
    result[2] = plane_from_triangle(corners[1], corners[0], corners[4]);
    result[3] = plane_from_triangle(corners[6], corners[2], corners[3]);
    // z planes
    result[4] = plane_from_triangle(corners[4], corners[6], corners[2]);
    result[5] = plane_from_triangle(corners[3], corners[7], corners[5]);
    return result;
}

fn sphere_intersects_frustum(
    center: vec3<f32>,
    radius: f32,
    frustum_planes: array<vec4<f32>, 6>
) -> bool {
    for (var i: u32 = 0u; i < 6u; i++) {
        let plane = frustum_planes[i];
        let d = dot(plane.xyz, center) + plane.w;
        let nlen2 = dot(plane.xyz, plane.xyz);
        if (nlen2 > 1e-9) {
            if (d < 0.0 && (d * d) > (radius * radius * nlen2)) {
                return false;
            }
        }
    }
    return true;
}

fn cluster_depth_from_z_slice(z_slice: u32, cluster_parameters: vec3<f32>) -> f32 {
    return (exp2(f32(z_slice) / cluster_parameters.z) - cluster_parameters.y) / cluster_parameters.x;
}

fn grid3d_to_index(grid: vec3<u32>, slice_resolution: vec2<u32>) -> u32 {
    return grid.x + (grid.y + grid.z * slice_resolution.y) * slice_resolution.x;
}

@compute @workgroup_size(4, 2, 4)
fn main(@builtin(global_invocation_id) global_id : vec3<u32>) {
    if (global_id.x >= CLUSTER_X || global_id.y >= CLUSTER_Y || global_id.z >= CLUSTER_Z) {
        return;
    }

    let cluster_index = grid3d_to_index(global_id, vec2<u32>(CLUSTER_X, CLUSTER_Y));

    // 从 deviceDepthToView 推导 near/far（reverse-Z）
    let B = camera.deviceDepthToView.x;
    let A = camera.deviceDepthToView.y;
    // deviceDepth=1 -> near, deviceDepth=0 -> far
    let near_depth = A / (1.0 + B);
    let far_depth = A / B;

    // Z slice depth -> [0,1] 参数（0=near, 1=far）
    let params = clusterParams.xyz;
    let depth0 = cluster_depth_from_z_slice(global_id.z, params);
    let depth1 = cluster_depth_from_z_slice(global_id.z + 1u, params);
    let r0 = clamp((depth0 - near_depth) / (far_depth - near_depth), 0.0, 1.0);
    let r1 = clamp((depth1 - near_depth) / (far_depth - near_depth), 0.0, 1.0);

    let minv = vec3<f32>(
        f32(global_id.x) / f32(CLUSTER_X),
        f32(global_id.y) / f32(CLUSTER_Y),
        r0
    );
    let maxv = vec3<f32>(
        f32(global_id.x + 1u) / f32(CLUSTER_X),
        f32(global_id.y + 1u) / f32(CLUSTER_Y),
        r1
    );

    let corners = full_frustum_corners();
    let sliced = slice_corners(corners, minv, maxv);
    let frustum = frustum_from_corners(sliced);

    var local_count: u32 = 0u;
    var local_lights: array<u32, ${MAX_LIGHTS_PER_CLUSTER}>;

    let light_count = min(u32(clusterParams.w), arrayLength(&pointLights));
    for (var i: u32 = 0u; i < light_count; i++) {
        let light = pointLights[i];
        let center = light.position_range.xyz;
        let radius = light.position_range.w;
        if (sphere_intersects_frustum(center, radius, frustum)) {
            if (local_count < MAX_LIGHTS_PER_CLUSTER) {
                local_lights[local_count] = i;
                local_count += 1u;
            }
        }
    }

    let write_offset = atomicAdd(&clusterData.offset, local_count);

    // 写入越界保护：如果超出容量则本 cluster 视为无灯光
    if (write_offset + local_count > CLUSTER_DATA_MAX) {
        clusterLookup[cluster_index].count = 0u;
        clusterLookup[cluster_index].offset = 1u;
        return;
    }

    for (var j: u32 = 0u; j < local_count; j++) {
        clusterData.data[write_offset + j] = local_lights[j];
    }

    clusterLookup[cluster_index].count = local_count;
    // +1: 跳过 clusterData.offset（当作 u32[] 读取时）
    clusterLookup[cluster_index].offset = write_offset + 1u;
}
`;

export class ClusterAssignPass {
  private readonly pipeline: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "cluster-assign",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: shader }), entryPoint: "main" },
    });
  }

  dispatch(
    encoder: GPUCommandEncoder,
    cameraBuffer: GPUBuffer,
    clusterParamsBuffer: GPUBuffer,
    pointLightsBuffer: GPUBuffer,
    clusterLookupBuffer: GPUBuffer,
    clusterDataBuffer: GPUBuffer,
  ) {
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: cameraBuffer } },
        { binding: 1, resource: { buffer: clusterParamsBuffer } },
        { binding: 2, resource: { buffer: pointLightsBuffer } },
        { binding: 3, resource: { buffer: clusterLookupBuffer } },
        { binding: 4, resource: { buffer: clusterDataBuffer } },
      ],
    });

    const pass = encoder.beginComputePass({ label: "cluster-assign" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(CLUSTER_X / 4, Math.ceil(CLUSTER_Y / 2), CLUSTER_Z / 4);
    pass.end();
  }
}
