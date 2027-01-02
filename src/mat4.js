// Small column-major 4x4 matrix library (WebGL convention).

export function identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

export function clone(m) { return new Float32Array(m); }

export function multiply(a, b) {
  // returns a * b
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k*4+r] * b[c*4+k];
      o[c*4+r] = s;
    }
  }
  return o;
}

export function transpose(m) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c*4+r] = m[r*4+c];
  return o;
}

export function invert(m) {
  const a = m;
  const inv = new Float32Array(16);
  const b00=a[0]*a[5]-a[1]*a[4], b01=a[0]*a[6]-a[2]*a[4], b02=a[0]*a[7]-a[3]*a[4];
  const b03=a[1]*a[6]-a[2]*a[5], b04=a[1]*a[7]-a[3]*a[5], b05=a[2]*a[7]-a[3]*a[6];
  const b06=a[8]*a[13]-a[9]*a[12], b07=a[8]*a[14]-a[10]*a[12], b08=a[8]*a[15]-a[11]*a[12];
  const b09=a[9]*a[14]-a[10]*a[13], b10=a[9]*a[15]-a[11]*a[13], b11=a[10]*a[15]-a[11]*a[14];
  let det = b00*b11 - b01*b10 + b02*b09 + b03*b08 - b04*b07 + b05*b06;
  if (!det) return identity();
  det = 1 / det;
  inv[0]=(a[5]*b11-a[6]*b10+a[7]*b09)*det;
  inv[1]=(a[2]*b10-a[1]*b11-a[3]*b09)*det;
  inv[2]=(a[13]*b05-a[14]*b04+a[15]*b03)*det;
  inv[3]=(a[10]*b04-a[9]*b05-a[11]*b03)*det;
  inv[4]=(a[6]*b08-a[4]*b11-a[7]*b07)*det;
  inv[5]=(a[0]*b11-a[2]*b08+a[3]*b07)*det;
  inv[6]=(a[12]*b04-a[14]*b02+a[15]*b01)*det;
  inv[7]=(a[9]*b02-a[8]*b04-a[11]*b01)*det;
  inv[8]=(a[4]*b10-a[5]*b08+a[7]*b06)*det;
  inv[9]=(a[1]*b08-a[0]*b10-a[3]*b06)*det;
  inv[10]=(a[13]*b02-a[12]*b03-a[15]*b00)*det;
  inv[11]=(a[8]*b03-a[9]*b02+a[11]*b00)*det;
  inv[12]=(a[5]*b05-a[6]*b05+a[7]*b04)*det;
  inv[13]=(a[0]*b05-a[1]*b05+a[3]*b04)*det;
  inv[14]=(a[12]*b01-a[13]*b00-a[15]*b02)*det;
  inv[15]=(a[8]*b00-a[9]*b02+a[10]*b01)*det;
  return inv;
}

export function perspective(fovyRadians, aspect, near, far) {
  const f = 1 / Math.tan(fovyRadians / 2);
  const o = new Float32Array(16);
  o[0] = f / aspect;
  o[5] = f;
  o[10] = (far + near) / (near - far);
  o[11] = -1;
  o[14] = (2 * far * near) / (near - far);
  return o;
}

export function ortho(left, right, bottom, top, near, far) {
  const o = identity();
  o[0] = 2 / (right - left);
  o[5] = 2 / (top - bottom);
  o[10] = -2 / (far - near);
  o[12] = -(right + left) / (right - left);
  o[13] = -(top + bottom) / (top - bottom);
  o[14] = -(far + near) / (far - near);
  return o;
}

export function translation(x, y, z) {
  const o = identity();
  o[12] = x; o[13] = y; o[14] = z;
  return o;
}

// Rotation-only matrix whose rows are the given orthonormal basis vectors
// (right, up, backward). Transforms world -> view for a camera looking along
// -backwardColumns[2]... i.e. forward = -backward.
export function basisView(right, up, backward) {
  const o = new Float32Array(16);
  // column-major storage: column 0 = (right.x, up.x, backward.x, 0), etc.
  o[0]=right[0]; o[1]=up[0]; o[2]=backward[0]; o[3]=0;
  o[4]=right[1]; o[5]=up[1]; o[6]=backward[1]; o[7]=0;
  o[8]=right[2]; o[9]=up[2]; o[10]=backward[2]; o[11]=0;
  o[12]=0; o[13]=0; o[14]=0; o[15]=1;
  return o;
}

export function transformPoint(m, x, y, z) {
  const w = m[3]*x + m[7]*y + m[11]*z + m[15];
  return [
    (m[0]*x + m[4]*y + m[8]*z + m[12]) / w,
    (m[1]*x + m[5]*y + m[9]*z + m[13]) / w,
    (m[2]*x + m[6]*y + m[10]*z + m[14]) / w,
  ];
}

export function transformDir(m, x, y, z) {
  return [
    m[0]*x + m[4]*y + m[8]*z,
    m[1]*x + m[5]*y + m[9]*z,
    m[2]*x + m[6]*y + m[10]*z,
  ];
}

// Inverse-transpose upper 3x3 of the model-view matrix, as mat3 (9 floats, column-major).
export function normalMatrix3(m) {
  const inv = invert(m);
  const t = transpose(inv);
  return new Float32Array([t[0],t[1],t[2], t[4],t[5],t[6], t[8],t[9],t[10]]);
}

// Extract the 6 frustum planes (normals point inward) from a view-projection matrix.
export function frustumPlanes(vp) {
  const planes = [];
  const row = (i) => [vp[i], vp[i+4], vp[i+8], vp[i+12]];
  const r3 = row(3), r0 = row(0), r1 = row(1), r2 = row(2);
  const combos = [
    [r3[0]+r0[0], r3[1]+r0[1], r3[2]+r0[2], r3[3]+r0[3]], // left
    [r3[0]-r0[0], r3[1]-r0[1], r3[2]-r0[2], r3[3]-r0[3]], // right
    [r3[0]+r1[0], r3[1]+r1[1], r3[2]+r1[2], r3[3]+r1[3]], // bottom
    [r3[0]-r1[0], r3[1]-r1[1], r3[2]-r1[2], r3[3]-r1[3]], // top
    [r3[0]+r2[0], r3[1]+r2[1], r3[2]+r2[2], r3[3]+r2[3]], // near
    [r3[0]-r2[0], r3[1]-r2[1], r3[2]-r2[2], r3[3]-r2[3]], // far
  ];
  for (const p of combos) {
    const l = Math.hypot(p[0], p[1], p[2]) || 1;
    planes.push([p[0]/l, p[1]/l, p[2]/l, p[3]/l]);
  }
  return planes;
}

export function sphereVisible(planes, cx, cy, cz, r) {
  for (const p of planes) {
    if (p[0]*cx + p[1]*cy + p[2]*cz + p[3] < -r) return false;
  }
  return true;
}

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
export function lerp(a, b, t) { return a + (b - a) * t; }

export const VEC = {
  norm(v) { const l = Math.hypot(v[0],v[1],v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; },
  cross(a,b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; },
  dot(a,b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; },
  scale(v,s) { return [v[0]*s, v[1]*s, v[2]*s]; },
  add(a,b) { return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; },
  sub(a,b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; },
};
