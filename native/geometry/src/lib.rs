pub const ABI_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq)]
pub struct Group {
    pub first_index: u32,
    pub index_count: u32,
    pub min: [f32; 3],
    pub max: [f32; 3],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GeometryError {
    Version,
    Length,
    Index,
    NonFinite,
    GroupSize,
}

pub fn group_triangles(
    positions: &[f32],
    indices: &[u32],
    triangles_per_group: u32,
) -> Result<Vec<Group>, GeometryError> {
    if positions.len() % 3 != 0 || indices.len() % 3 != 0 || indices.len() > u32::MAX as usize {
        return Err(GeometryError::Length);
    }
    let size = (triangles_per_group as usize)
        .checked_mul(3)
        .filter(|&n| n > 0)
        .ok_or(GeometryError::GroupSize)?;
    if positions.iter().any(|v| !v.is_finite()) {
        return Err(GeometryError::NonFinite);
    }
    if indices.iter().any(|&i| i as usize >= positions.len() / 3) {
        return Err(GeometryError::Index);
    }
    let mut groups = Vec::with_capacity(indices.len().div_ceil(size));
    for (number, part) in indices.chunks(size).enumerate() {
        let (min, max) = bounds(positions, part);
        groups.push(Group {
            first_index: (number * size) as u32,
            index_count: part.len() as u32,
            min,
            max,
        });
    }
    Ok(groups)
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
fn bounds(positions: &[f32], indices: &[u32]) -> ([f32; 3], [f32; 3]) {
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];
    for &index in indices {
        for axis in 0..3 {
            let value = positions[index as usize * 3 + axis];
            min[axis] = min[axis].min(value);
            max[axis] = max[axis].max(value);
        }
    }
    (min, max)
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
fn bounds(positions: &[f32], indices: &[u32]) -> ([f32; 3], [f32; 3]) {
    use core::arch::wasm32::*;
    let mut lo = f32x4_splat(f32::INFINITY);
    let mut hi = f32x4_splat(f32::NEG_INFINITY);
    for &index in indices {
        let i = index as usize * 3;
        let v = f32x4(positions[i], positions[i + 1], positions[i + 2], 0.0);
        lo = f32x4_min(lo, v);
        hi = f32x4_max(hi, v);
    }
    (
        [
            f32x4_extract_lane::<0>(lo),
            f32x4_extract_lane::<1>(lo),
            f32x4_extract_lane::<2>(lo),
        ],
        [
            f32x4_extract_lane::<0>(hi),
            f32x4_extract_lane::<1>(hi),
            f32x4_extract_lane::<2>(hi),
        ],
    )
}

// ABI v1: little-endian u32 header [version, position floats, indices, triangles/group,
// output capacity], then positions and indices; output records are [first, count, min3, max3].
// The caller owns one allocation and retains its original geometry for fallback.
#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    #[no_mangle]
    pub extern "C" fn geometry_alloc(len: u32) -> *mut u32 {
        let words = (len as usize).div_ceil(4);
        let mut data = vec![0u32; words].into_boxed_slice();
        let ptr = data.as_mut_ptr();
        core::mem::forget(data);
        ptr
    }
    #[no_mangle]
    pub unsafe extern "C" fn geometry_free(ptr: *mut u32, len: u32) {
        if !ptr.is_null() {
            drop(Box::from_raw(core::ptr::slice_from_raw_parts_mut(
                ptr,
                (len as usize).div_ceil(4),
            )));
        }
    }
    #[no_mangle]
    pub unsafe extern "C" fn geometry_process(ptr: *mut u32, len: u32) -> i32 {
        if ptr.is_null() || len % 4 != 0 || len < 20 {
            return -1;
        }
        let data = core::slice::from_raw_parts_mut(ptr, len as usize / 4);
        if data[0] != ABI_VERSION {
            return -2;
        }
        let (p, i, size, capacity) = (
            data[1] as usize,
            data[2] as usize,
            data[3],
            data[4] as usize,
        );
        let Some(end) = 5usize.checked_add(p).and_then(|n| n.checked_add(i)) else {
            return -1;
        };
        let Some(required) = capacity.checked_mul(8).and_then(|n| n.checked_add(end)) else {
            return -1;
        };
        if required != data.len() {
            return -1;
        }
        let positions = core::slice::from_raw_parts(data.as_ptr().add(5) as *const f32, p);
        let indices = &data[5 + p..end];
        let Ok(groups) = group_triangles(positions, indices, size) else {
            return -3;
        };
        if groups.len() > capacity {
            return -4;
        }
        for (row, group) in groups.iter().enumerate() {
            let at = end + row * 8;
            data[at] = group.first_index;
            data[at + 1] = group.index_count;
            for axis in 0..3 {
                data[at + 2 + axis] = group.min[axis].to_bits();
                data[at + 5 + axis] = group.max[axis].to_bits();
            }
        }
        groups.len() as i32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grouping_and_invalid_input() {
        assert!(group_triangles(&[], &[], 1).unwrap().is_empty());
        let p = [-2., 1., 3., 4., -5., 6., 0., 2., -1.];
        let groups = group_triangles(&p, &[0, 1, 2, 2, 1, 0], 1).unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].min, [-2., -5., -1.]);
        assert_eq!(groups[1].first_index, 3);
        assert_eq!(
            group_triangles(&p, &[3, 0, 1], 1),
            Err(GeometryError::Index)
        );
        assert_eq!(group_triangles(&p, &[0], 1), Err(GeometryError::Length));
    }
}
