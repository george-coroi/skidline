// node tools/slim_glb.mjs models/x.glb  -> rewrites it smaller for download:
// vertex colours become 8-bit (were 16-bit), and attributes the game never reads (TEXCOORD_0) are dropped.
// --qpos (scenery only): positions become 16-bit; the game undoes it with mesh.userData.q (centre xyz, half-size xyz) in sceneryGeo.
// Run again after re-exporting a model from Blender.
import fs from 'fs';
const f=process.argv[2], b=fs.readFileSync(f), jl=b.readUInt32LE(12), j=JSON.parse(b.subarray(20,20+jl));
const bin=b.subarray(20+jl+8), parts=[], views=[]; let off=0;
const SIZE={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}, N={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
const put=(buf,target,stride)=>{const pad=(4-off%4)%4;if(pad)parts.push(Buffer.alloc(pad));off+=pad;views.push({buffer:0,byteOffset:off,byteLength:buf.length,...(target?{target}:{}),...(stride?{byteStride:stride}:{})});parts.push(buf);off+=buf.length;return views.length-1};
const read=a=>{const v=j.bufferViews[a.bufferView];if(v.byteStride)throw Error('strided');return bin.subarray((v.byteOffset||0)+(a.byteOffset||0),(v.byteOffset||0)+(a.byteOffset||0)+a.count*N[a.type]*SIZE[a.componentType])};
const QPOS=process.argv.includes('--qpos'), qOf={};
const role={};for(const m of j.meshes)for(const p of m.primitives){if(QPOS)qOf[p.attributes.POSITION]=m;
  for(const k of Object.keys(p.attributes)){if(k.startsWith('TEXCOORD')){delete p.attributes[k];continue}role[p.attributes[k]]=k}if(p.indices!=null)role[p.indices]='IDX'}
const acc=[],map={};
j.accessors.forEach((a,i)=>{if(!(i in role))return;let raw=Buffer.from(read(a)),na={...a};delete na.byteOffset;
  if(role[i].startsWith('COLOR')&&a.componentType===5123){const n=N[a.type],src=new Uint16Array(raw.buffer,raw.byteOffset,a.count*n),dst=new Uint8Array(a.count*4).fill(255);
    for(let v=0;v<a.count;v++)for(let k=0;k<n;k++)dst[v*4+k]=Math.round(src[v*n+k]/257);raw=Buffer.from(dst.buffer);na.componentType=5121;na.type='VEC4';na.normalized=true}
  if(QPOS&&role[i]==='POSITION'&&a.componentType===5126){const src=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length)),q=[0,0,0,0,0,0],dst=new Int16Array(a.count*4);
    for(let k=0;k<3;k++){q[k]=(a.max[k]+a.min[k])/2;q[k+3]=Math.max((a.max[k]-a.min[k])/2,1e-6)}
    for(let v=0;v<a.count;v++)for(let k=0;k<3;k++)dst[v*4+k]=Math.round((src[v*3+k]-q[k])/q[k+3]*32767);
    raw=Buffer.from(dst.buffer);na.componentType=5122;na.normalized=true;na.min=[-32767,-32767,-32767];na.max=[32767,32767,32767];qOf[i].extras={q};na.__stride=8}
  na.bufferView=put(raw,role[i]==='IDX'?34963:34962,na.__stride);delete na.__stride;map[i]=acc.length;acc.push(na)});
for(const m of j.meshes)for(const p of m.primitives){for(const k in p.attributes)p.attributes[k]=map[p.attributes[k]];if(p.indices!=null)p.indices=map[p.indices]}
j.accessors=acc;j.bufferViews=views;const B=Buffer.concat(parts);j.buffers=[{byteLength:B.length}];
let js=Buffer.from(JSON.stringify(j));js=Buffer.concat([js,Buffer.alloc((4-js.length%4)%4,0x20)]);const bp=Buffer.concat([B,Buffer.alloc((4-B.length%4)%4)]);
const h=Buffer.alloc(12);h.writeUInt32LE(0x46546C67,0);h.writeUInt32LE(2,4);h.writeUInt32LE(12+8+js.length+8+bp.length,8);
const c=(t,d)=>{const x=Buffer.alloc(8);x.writeUInt32LE(d.length,0);x.writeUInt32LE(t,4);return Buffer.concat([x,d])};
fs.writeFileSync(f,Buffer.concat([h,c(0x4E4F534A,js),c(0x004E4942,bp)]));console.log(f,b.length,'->',12+8+js.length+8+bp.length);
