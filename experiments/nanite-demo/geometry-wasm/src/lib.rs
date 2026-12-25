use std::collections::HashMap;
use std::arch::wasm32::*;

pub struct Parser {
    pending: Vec<u8>,
    positions: Vec<[f64; 3]>,
    normals: Vec<[f64; 3]>,
    uvs: Vec<[f64; 2]>,
    vertices: Vec<f32>,
    indices: Vec<u32>,
    seen: HashMap<String, u32>,
    scale: f64,
    failed: bool,
}

impl Parser {
    fn line(&mut self, line: &[u8]) -> Option<()> {
        let line = std::str::from_utf8(line).ok()?;
        let mut words = line.split_whitespace();
        match words.next()? {
            "v" => self.positions.push([words.next()?.parse().ok()?, words.next()?.parse().ok()?, words.next()?.parse().ok()?]),
            "vn" => self.normals.push([words.next()?.parse().ok()?, words.next()?.parse().ok()?, words.next()?.parse().ok()?]),
            "vt" => self.uvs.push([words.next()?.parse().ok()?, words.next()?.parse().ok()?]),
            "f" => {
                let mut count = 0;
                for token in words {
                    let index = if let Some(index) = self.seen.get(token) { *index } else {
                        let mut parts = token.split('/');
                        let p = parts.next()?.parse::<usize>().ok()?.checked_sub(1)?;
                        let t = parts.next()?.parse::<usize>().ok()?.checked_sub(1)?;
                        let n = parts.next()?.parse::<usize>().ok()?.checked_sub(1)?;
                        if parts.next().is_some() { return None; }
                        let p = *self.positions.get(p)?;
                        let n = *self.normals.get(n)?;
                        let t = *self.uvs.get(t)?;
                        let wrap = |v: f64| { let v = v % 1.0; if v < 0.0 { 1.0 - v.abs() } else { v } };
                        // Multiplication is performed in f64, as in the JS loader, before conversion to f32.
                        let xy = f64x2_mul(f64x2(p[0], p[1]), f64x2_splat(self.scale));
                        let index = (self.vertices.len() / 8) as u32;
                        self.vertices.extend_from_slice(&[f64x2_extract_lane::<0>(xy) as f32, f64x2_extract_lane::<1>(xy) as f32, (p[2] * self.scale) as f32, n[0] as f32, n[1] as f32, n[2] as f32, wrap(t[0]) as f32, (1.0 - wrap(t[1])) as f32]);
                        self.seen.insert(token.to_owned(), index);
                        index
                    };
                    self.indices.push(index);
                    count += 1;
                }
                if count != 3 { return None; }
            }
            _ => return None,
        }
        Some(())
    }
    fn feed(&mut self, bytes: &[u8], final_chunk: bool) {
        self.pending.extend_from_slice(bytes);
        let end = if final_chunk { self.pending.len() } else { self.pending.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1) };
        let data = self.pending.drain(..end).collect::<Vec<_>>();
        for line in data.split(|b| *b == b'\n') {
            if !line.is_empty() && self.line(line).is_none() { self.failed = true; break; }
        }
    }
}

#[no_mangle]
pub extern "C" fn parser_new(scale: f64) -> *mut Parser {
    Box::into_raw(Box::new(Parser { pending: Vec::new(), positions: Vec::new(), normals: Vec::new(), uvs: Vec::new(), vertices: Vec::new(), indices: Vec::new(), seen: HashMap::new(), scale, failed: false }))
}
#[no_mangle]
pub unsafe extern "C" fn parser_free(parser: *mut Parser) { drop(Box::from_raw(parser)); }
#[no_mangle]
pub extern "C" fn alloc(size: usize) -> *mut u8 { let mut buf = Vec::<u8>::with_capacity(size); let ptr = buf.as_mut_ptr(); std::mem::forget(buf); ptr }
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, size: usize) { drop(Vec::from_raw_parts(ptr, 0, size)); }
#[no_mangle]
pub unsafe extern "C" fn parser_feed(parser: *mut Parser, ptr: *const u8, len: usize, final_chunk: bool) -> bool {
    let parser = &mut *parser;
    parser.feed(std::slice::from_raw_parts(ptr, len), final_chunk);
    !parser.failed
}
#[no_mangle]
pub unsafe extern "C" fn vertices_ptr(parser: *const Parser) -> *const f32 { (*parser).vertices.as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn vertices_len(parser: *const Parser) -> usize { (*parser).vertices.len() }
#[no_mangle]
pub unsafe extern "C" fn indices_ptr(parser: *const Parser) -> *const u32 { (*parser).indices.as_ptr() }
#[no_mangle]
pub unsafe extern "C" fn indices_len(parser: *const Parser) -> usize { (*parser).indices.len() }
