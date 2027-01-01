import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// the race number, signs and banners are drawn with the web font, so wait for it (but never more than 1.5 s)
await Promise.race([document.fonts.ready.then(()=>document.fonts.load('900 80px Archivo')),new Promise(r=>setTimeout(r,1500))]).catch(()=>{});

// sun haze: looking towards the sun, the fog takes on the sky's warm glow, so distant hills and trees sit in the same light as the sky
// (a few extra lines in three.js's own fog code, so every material gets it; sun direction as in the sky shader and placeSun)
THREE.ShaderChunk.fog_pars_vertex+='\n#ifdef USE_FOG\nvarying vec3 vFogDir;\n#endif';
THREE.ShaderChunk.fog_vertex+='\n#ifdef USE_FOG\nvFogDir=(vec4(mvPosition.xyz,0.0)*viewMatrix).xyz;\n#endif';
THREE.ShaderChunk.fog_pars_fragment+='\n#ifdef USE_FOG\nvarying vec3 vFogDir;\n#endif';
THREE.ShaderChunk.fog_fragment=THREE.ShaderChunk.fog_fragment.replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
  'float sunHz=pow(max(dot(normalize(vFogDir),normalize(vec3(-70.,52.,62.))),0.),4.)*0.7;\n\tgl_FragColor.rgb = mix( gl_FragColor.rgb, mix(fogColor,fogColor*vec3(1.22,1.06,0.86)+vec3(0.04,0.02,0.),sunHz), fogFactor );');

const $ = s => document.querySelector(s);
const W = 6.5, STEP = 2;           // road half-width, metres between road samples
const SURF = {
  tarmac:{grip:0.95, top:1.0, col:0x4a4b4f, name:'TARMAC', dust:0xd8d8d8},
  gravel:{grip:0.5, top:0.93, col:0xa8865a, name:'GRAVEL', dust:0xc9a777},
  snow:{grip:0.36, top:0.88, col:0xe6ecf0, name:'SNOW', dust:0xffffff},
  off:{grip:0.48, top:0.9, name:'OFF ROAD'}   // grass handles almost like gravel and costs only a little speed, so a wide line doesn't kill your momentum
};
// weather, picked from the stage code so everyone on one code gets the same: rain (a snowstorm in Alpine), thick fog, or clear.
// Rain makes the road slippery; the computer lap that sets the medals drives in it too, so the medal times allow for it.
const WEATHER={clear:{name:'',grip:{}},rain:{name:'in the rain',grip:{tarmac:0.78,gravel:0.88,off:0.9}},storm:{name:'in a snowstorm',grip:{}},fog:{name:'in thick fog',grip:{}}};
const pickWeather=(code,biome)=>{const w=rngFrom(code+'/weather')();return w<0.2?(biome.name==='Alpine'?'storm':'rain'):w<0.34?'fog':'clear'};
const SURF_KEYS=['gravel','tarmac','snow'];
const BIOMES = [
  // sky = horizon/fog colour, top = sky overhead, low/hi = ground in valleys/on rises, rock = steep slopes, hills = far silhouettes
  {name:'Forest', sky:0xc9dbe0, top:0x6f9fcf, ground:0x5d7a3a, low:0x4b6c34, hi:0x9aa955, rock:0x7d7466, tuft:0x7a9a3c, hills:0x8fa9b3, tree:0x3a6835, blob:false, surfs:['gravel','gravel','tarmac']},
  {name:'Alpine', sky:0xdfe8ee, top:0x86acd6, ground:0xdde6eb, low:0xc2cfd9, hi:0xf6f9fb, rock:0x6f7479, tuft:null, hills:0xb4c4d2, tree:0x2c4a3a, blob:false, surfs:['snow','snow','gravel']},
  {name:'Canyon', sky:0xf3d2a8, top:0x7aa6cf, ground:0xc98d52, low:0xa9693b, hi:0xe2b16f, rock:0x9a5535, tuft:0xb5a55a, hills:0xd49a72, tree:0x6f7d3e, blob:true, surfs:['gravel','gravel','tarmac']},
];
const COLOURS = ['#ff7a1a','#2f7de1','#e23b3b','#f2c230','#f4efe6'];
const MEDALS = [['GOLD',30],['SILVER',27],['BRONZE',24]];   // average speed in m/s needed, only if the racing-line driver finds no clean lap (see planLine)

// ---------- seeded randomness ----------
function hashStr(s){let h=1779033703^s.length;for(let i=0;i<s.length;i++){h=Math.imul(h^s.charCodeAt(i),3432918353);h=h<<13|h>>>19}return h>>>0}
function rngFrom(seed){let a=hashStr(seed);return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
// smooth seeded gradient noise in 2D (about -0.7..0.7), for the ground's shape
function perlin(seed){
  const g=(i,j)=>{let h=Math.imul(i,374761393)+Math.imul(j,668265263)+seed|0;h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296*6.2832};
  const d=(i,j,x,z)=>{const a=g(i,j);return Math.cos(a)*(x-i)+Math.sin(a)*(z-j)}, f=t=>t*t*t*(t*(t*6-15)+10);
  return(x,z)=>{const i=Math.floor(x),j=Math.floor(z),u=f(x-i),v=f(z-j),a=d(i,j,x,z),b=d(i+1,j,x,z),c=d(i,j+1,x,z),e=d(i+1,j+1,x,z);return a+(b-a)*u+(c-a)*v+(a-b-c+e)*u*v}}
const store={get(k){try{return localStorage.getItem('skidline-'+k)}catch{return null}},set(k,v){try{localStorage.setItem('skidline-'+k,v)}catch{}}};

// ---------- custom track codes: "E." + base64url JSON {b:biome, p:[[x,z,surface],...]} ----------
const encodeCustom=(b,p)=>'E.'+btoa(JSON.stringify({b,p})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function parseCustom(code){
  // codes come from links friends send, so check everything
  try{
    const j=JSON.parse(atob(code.slice(2).replace(/-/g,'+').replace(/_/g,'/')));
    if(!Array.isArray(j.p))return null;
    const p=[];
    for(const q of j.p.slice(0,300)){
      if(!Array.isArray(q))return null;
      const x=clamp(Math.round(+q[0]),-8000,8000), z=clamp(Math.round(+q[1]),-8000,8000), s=clamp(Math.round(+q[2])||0,0,2);
      if(!Number.isFinite(x)||!Number.isFinite(z))return null;
      const l=p[p.length-1]; if(!l||Math.hypot(x-l[0],z-l[1])>=5)p.push([x,z,s]);
    }
    return p.length>=3?{b:clamp(Math.round(+j.b)||0,0,BIOMES.length-1),p}:null;
  }catch{return null}
}

// ---------- track data (pure, deterministic from code) ----------
function makeTrack(code){
  const rnd=rngFrom(code), custom=code.startsWith('E.')?parseCustom(code):null;
  if(code.startsWith('E.')&&!custom)return null;
  const biome=custom?BIOMES[custom.b]:BIOMES[Math.floor(rnd()*BIOMES.length)];
  const ctrl=[];
  if(custom) custom.p.forEach(q=>ctrl.push(new THREE.Vector3(q[0],0,q[1])));
  let curve, loop=!custom;
  if(!custom){
    // a closed circuit: the distance from a centre rises and falls in a few smooth waves, giving lobes, hairpins and long sweepers.
    // Seen from the centre the loop never doubles back, so it cannot cross itself; parts that come too close are retried with calmer waves.
    const waves=[[2,0.3],[3,0.26],[4,0.16],[5,0.12],[7,0.07],[11,0.03]].map(([k,m])=>({k,a:rnd()*m,p:rnd()*6.3})), K=120, jit=[...Array(K)].map(()=>rnd()-0.5), dir=rnd()<0.5?1:-1;
    // narrow pockets cut in or pushed out of the loop: each gives a pair of tight corners or a hairpin
    const pockets=[...Array(3+Math.floor(rnd()*3))].map(()=>({at:0.6+rnd()*5.1,a:(rnd()<0.6?-1:1)*(0.22+rnd()*0.28),w:0.1+rnd()*0.12}));
    // fingers: long narrow pushes outward; the road runs out, turns through a true 180° hairpin at the tip and comes back
    for(let f=0,m=1+Math.floor(rnd()*2);f<m;f++)pockets.push({at:0.8+f*2.6+rnd()*1.6,a:0.42+rnd()*0.2,w:0.075+rnd()*0.02});
    const wrapA=a=>((a+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
    for(let calm=1;calm>0.2;calm*=0.75){
      ctrl.length=0;
      for(let k=0;k<K;k++){
        const t=(k+jit[k]*0.4)/K*Math.PI*2*dir; let R=1; for(const w of waves)R+=w.a*calm*Math.sin(w.k*t+w.p);
        for(const q of pockets)R+=q.a*calm*Math.exp(-((wrapA(t*dir-q.at)/q.w)**2));
        ctrl.push(new THREE.Vector3(Math.sin(t)*Math.max(R,0.4)*330,0,Math.cos(t)*Math.max(R,0.4)*330));
      }
      curve=new THREE.CatmullRomCurve3(ctrl,true,'centripetal');
      const sc=2300/curve.getLength(); ctrl.forEach(p=>p.multiplyScalar(sc)); curve=new THREE.CatmullRomCurve3(ctrl,true,'centripetal');
      if(minGap(curve.getSpacedPoints(600))>32)break;
    }
  } else curve=new THREE.CatmullRomCurve3(ctrl,false,'centripetal');
  curve.arcLengthDivisions=3000;   // fine length table, so the samples really are evenly spaced (the default 200 left them uneven)
  const n=Math.floor(curve.getLength()/STEP);
  if(n<80)return null;                                    // too short to race
  const pts=curve.getSpacedPoints(n);
  const ph=[rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3], L=n*STEP;
  // on a loop the hills must repeat exactly once round, so each wave fits a whole number of times
  const wave=(s,period,p)=>Math.sin((loop?Math.max(1,Math.round(L/period))*2*Math.PI/L:1/period*2*Math.PI)*s+p);
  const N=n+1, px=new Float32Array(N), py=new Float32Array(N), pz=new Float32Array(N), tx=new Float32Array(N), tz=new Float32Array(N), surf=[];
  let cur=biome.surfs[0];
  for(let i=0;i<N;i++){
    const s=i*STEP; px[i]=pts[i].x; pz[i]=pts[i].z;
    py[i]=5*wave(s,597,ph[0])+2.4*wave(s,239,ph[1])+0.8*wave(s,88,ph[2]);
    if(custom){const seg=Math.min(ctrl.length-2,Math.floor(curve.getUtoTmapping(i/n)*(ctrl.length-1)));cur=SURF_KEYS[custom.p[seg][2]]}
    else if(i%140===0&&i>0)cur=loop&&i>n-140?biome.surfs[0]:biome.surfs[Math.floor(rnd()*biome.surfs.length)];   // a loop ends on the surface it started on, so there is no seam at the line
    surf.push(cur);
  }
  for(let i=0;i<N;i++){const j=Math.min(i+1,N-1),k=j===i?i-1:i; let dx=px[j]-px[k],dz=pz[j]-pz[k],l=Math.hypot(dx,dz)||1; tx[i]=dx/l; tz[i]=dz/l;}
  // jumps (a kicker ramp that ends in a ledge) and drops (the road steps down), only on straight-ish bits
  const bendAt=k=>{k=clamp(k,4,n-4);return tx[k-4]*tz[k+4]-tz[k-4]*tx[k+4]};
  const features=[], fr=rngFrom(code+'/features');
  const straight=i=>{for(let k=i-14;k<=i+14;k+=2)if(Math.abs(bendAt(k))>0.16)return false;return true};
  for(let i=70+Math.floor(fr()*60);i<n-60&&features.length<6;i+=100+Math.floor(fr()*100)){
    let tries=0; while(!straight(i)&&tries++<25)i+=3;   // slide forward to the next straight bit
    if(tries>25||i>=n-60)continue;
    if(fr()<0.55){ const A=1.5+fr()*1.1; for(let k=i-9;k<=i;k++){const t=(k-(i-9))/9;py[k]+=A*t*t*(3-2*t)} features.push({i,type:'jump'}) }
    else if(!loop||i<n-240){ const D=2+fr()*1.6; for(let k=i+1;k<N;k++)py[k]-=D;
      // on a loop the road must get back up to where it started, so it climbs the drop back gently over the next 320 m
      if(loop)for(let k=i+40;k<N;k++)py[k]+=D*Math.min(1,(k-i-40)/160);
      features.push({i,type:'drop'}) }
  }
  if(custom){
    const up=new Float32Array(N), down=new Float32Array(N), SEP=7, R=50;
    for(let i=0;i<N;i++)for(let j=i+70;j<N;j++){
      if(Math.hypot(px[i]-px[j],pz[i]-pz[j])>=2*W+2)continue;
      const dy=py[j]-py[i]; if(Math.abs(dy)>=SEP)continue;
      if(dy>=0)up[j]=Math.max(up[j],SEP-dy); else down[j]=Math.max(down[j],SEP+dy);   // the smaller move: over the top or underneath
    }
    const add=new Float32Array(N);
    for(const [arr,sg] of [[up,1],[down,-1]]){const m=new Float32Array(N);
      for(let j=0;j<N;j++)if(arr[j]>0)for(let k=Math.max(0,j-R);k<=Math.min(N-1,j+R);k++){const t=1-Math.abs(k-j)/R;m[k]=Math.max(m[k],arr[j]*t*t*(3-2*t))}
      for(let k=0;k<N;k++)add[k]+=sg*m[k]}
    for(let k=0;k<N;k++)py[k]+=add[k];
  }
  // the land away from the road: warped fractal noise shaped per biome (rolling hills, sharp ridges, stepped sandstone benches),
  // gentle beside the road so the high camera still sees the way ahead, growing into valley walls further out
  const nz=perlin(hashStr(code+'/ground')), fbm=(x,z)=>{let v=0,a=1,f=1;for(let k=0;k<4;k++){v+=a*nz(x*f+k*17.3,z*f-k*9.1);a*=0.5;f*=2.03}return v};
  const hill=(x,z,d)=>{
    const wx=x+45*nz(x*0.003,z*0.003+5), wz=z+45*nz(x*0.003+9,z*0.003);
    let w=clamp((d-W-30)/170,0,1); w=w*w*(3-2*w); const amp=0.4+0.6*w;
    if(biome.name==='Alpine'){let r=0,a=1,f=1/210;for(let k=0;k<4;k++){const q=1-Math.abs(nz(wx*f+k*7,wz*f-k*3)*1.4);r+=a*q*q;a*=0.5;f*=2.1}return (24*r-12)*amp+w*40+3}
    let h=10*fbm(wx/190,wz/190)*amp+w*(biome.blob?26:18)+4;
    if(biome.blob){const T=5,q=h/T,i=Math.floor(q),t=clamp((q-i-0.6)/0.3,0,1);h=(i+t*t*(3-2*t))*T}   // flat treads, steep risers
    return h};
  const heightAt=(x,z,yn,d)=>{let k=clamp((d-W-8)/30,0,1);k=k*k*(3-2*k);return yn-0.2+k*hill(x,z,d)};   // ground beside the road sits just below it, so the road is not on a bank
  const cps=[0.2,0.4,0.6,0.8].map(f=>Math.floor(n*f)), start=6, finish=loop?n-4:n-8, dist=(finish-start)*STEP;
  return {code,custom,loop,biome,n,px,py,pz,tx,tz,surf,heightAt,cps,start,finish,features,bendAt,medals:MEDALS.map(([m,v])=>[m,dist/v]),night:!custom&&rngFrom(code+'/night')()<0.25,weather:custom?'clear':pickWeather(code,biome)};   // about one stage in four is run at night
}
// smallest distance between two parts of a closed path that are far apart along it (a spatial grid keeps this fast)
function minGap(p){
  const g=new Map(), C=40, m=p.length-1; let best=1e9;
  p.forEach((q,i)=>{const k=Math.floor(q.x/C)+','+Math.floor(q.z/C);if(!g.has(k))g.set(k,[]);g.get(k).push(i)});
  p.forEach((q,i)=>{const cx=Math.floor(q.x/C),cz=Math.floor(q.z/C);
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const j of g.get((cx+a)+','+(cz+b))||[]){
      const along=Math.min(Math.abs(i-j),m-Math.abs(i-j))*(2300/m); if(along<90)continue;
      best=Math.min(best,Math.hypot(q.x-p[j].x,q.z-p[j].z))}});
  return best;
}
{ // self-checks: same code gives the same stage, custom codes round-trip, bad codes are refused
  const a=makeTrack('CHECK'),b=makeTrack('CHECK'),c=makeTrack('OTHER');
  console.assert(a.n===b.n&&a.px[200]===b.px[200]&&a.py[300]===b.py[300],'stage not deterministic');
  console.assert(a.px[200]!==c.px[200],'different codes gave same stage');
  console.assert(a.loop&&Math.hypot(a.px[0]-a.px[a.n],a.pz[0]-a.pz[a.n])<1&&Math.abs(a.py[0]-a.py[a.n])<0.05,'loop does not close');
  const e=makeTrack(encodeCustom(1,[[0,0,1],[0,200,1],[100,400,2],[100,600,2]]));
  console.assert(e&&e.biome.name==='Alpine'&&e.surf[5]==='tarmac'&&e.surf[e.n-5]==='snow','custom track wrong');
  console.assert(['A','B','C','D'].some(c=>makeTrack(c).features.length>0),'no jumps or drops generated');
  {const f8=makeTrack(encodeCustom(0,[[0,0,0],[150,150,0],[300,0,0],[150,-150,0],[0,0,0],[-150,150,0],[-300,0,0],[-150,-150,0],[-20,-20,0]]));let worst=99;
   for(let i=0;i<=f8.n;i++)for(let j=i+70;j<=f8.n;j++)if(Math.hypot(f8.px[i]-f8.px[j],f8.pz[i]-f8.pz[j])<2*W+2)worst=Math.min(worst,Math.abs(f8.py[i]-f8.py[j]));
   console.assert(worst>=6.5,'crossing roads too close in height: '+worst)}
  console.assert(makeTrack('E.notvalid')===null&&makeTrack(encodeCustom(0,[[0,0,0],[0,50,0],[0,90,0]]))===null,'bad custom accepted');
}

// ---------- three.js setup ----------
// LITE graphics (?gfx=lite, or Q): for school laptops. The LOW look (shadows, smooth edges, full resolution) with about the scenery budget of v69, which ran well on them
// first visit: software drawing starts on MINIMUM; built-in graphics (Intel, AMD "Radeon Graphics"/Vega) or a 4-thread processor start on LITE; a saved choice always wins
// touchscreens start on LITE too, drawn sharper than on a laptop (their screens are dense, and the resolution drops by itself if needed)
const TOUCH=matchMedia('(pointer:coarse)').matches; document.body.classList.toggle('touch',TOUCH);
const firstQuality=()=>{if(TOUCH)return 'lite';try{const g=document.createElement('canvas').getContext('webgl'),e=g?.getExtension('WEBGL_debug_renderer_info'),r=e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):'';g?.getExtension('WEBGL_lose_context')?.loseContext();
  if(/SwiftShader|llvmpipe|Basic Render/i.test(r))return 'minimum';   // no graphics chip in use: the processor draws everything, so start on the lightest setting
  return (/Intel(?!.*Arc)|Radeon(\(TM\))? Graphics|Vega/i.test(r)||(navigator.hardwareConcurrency||8)<=4)?'lite':'high'}catch{return 'high'}};
let quality=new URLSearchParams(location.search).get('gfx')||store.get('quality')||firstQuality();
const ULTRA=quality==='minimum', LITE=ULTRA||quality==='lite', isHi=()=>quality==='high'||quality==='ultra';   // the ULTRA name means MINIMUM inside the code (history); the ULTRA setting is quality==='ultra'   // ULTRA: LITE plus no shadows or smoothing, simple lighting, lower resolution, shorter view, fewer plants (the first LITE, kept just in case)
const RICH=quality==='ultra';   // the film look: relief in the snow, snow banks, a low evening sun (switching to or from ULTRA reloads the page, so this never changes)
const renderer=new THREE.WebGLRenderer({antialias:!ULTRA&&!RICH,powerPreference:'high-performance'});
renderer.setPixelRatio(ULTRA?0.7:LITE?1:Math.min(devicePixelRatio,1.5)); renderer.setSize(innerWidth,innerHeight);   // 2x pixel ratio was the biggest GPU cost
renderer.shadowMap.enabled=!ULTRA; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.18; let snowOn=null, expBase=1.18;
document.body.prepend(renderer.domElement);
const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(50,innerWidth/innerHeight,0.5,ULTRA?520:LITE?800:1200);
// golden hour: a low, warm sun for long shadows, and a cool sky fill so the shade stays blue rather than grey
// colour looks, picked with ?look=name: sun colour and strength, sky fill, exposure, then the final grade (saturation, contrast, warmth, vignette, lifted shadows)
// also the sky: gold = warm haze at the horizon, hz = horizon tint [colour, amount], top = sky overhead tint, fog = how far you see (x)
const SUN_AT=new THREE.Vector3(-70,RICH?27:52,62).normalize();   // ULTRA: a lower sun, so shadows cross the road
const LOOKS={now:{sun:0xffc68a,si:3.1,hemi:0.35,exp:1,sat:0.94,con:0.12,warm:1,vig:0.42,lift:0,gold:0.3,fog:1},
  daylight:{sun:0xfff3e2,si:3.8,hemi:0.6,exp:1.1,sat:1.12,con:0.12,warm:0.2,vig:0.2,lift:0,gold:0.08,hz:[0xbfdcf2,0.45],top:[0x3f86d8,0.6],fog:1.7},
  vivid:{sun:0xffe6c4,si:3.6,hemi:0.5,exp:1.08,sat:1.35,con:0.2,warm:0.4,vig:0.25,lift:0,gold:0.15,hz:[0xa8d4f0,0.35],top:[0x2f7fe0,0.7],fog:1.8},
  pastel:{sun:0xfff4e6,si:3.0,hemi:0.8,exp:1.22,sat:0.85,con:0,warm:0.4,vig:0.1,lift:0.06,gold:0.2,hz:[0xf2e6f0,0.35],top:[0x9cc3ec,0.4],fog:1.2},
  sunset:{sun:0xff9a52,si:3.6,hemi:0.4,exp:1.0,sat:1.12,con:0.14,warm:2.2,vig:0.4,lift:0.01,gold:0.7,hz:[0xffb070,0.35],top:[0x5b7fb8,0.3],fog:1.1},
  crisp:{sun:0xeef4ff,si:3.3,hemi:0.6,exp:1.12,sat:1.0,con:0.1,warm:-0.6,vig:0.2,lift:0.02,gold:0,hz:[0xd7e6f5,0.5],top:[0x6a9ad6,0.4],fog:1.4},
  moody:{sun:0xffd9ad,si:3.2,hemi:0.45,exp:1.0,sat:0.92,con:0.32,warm:0.7,vig:0.55,lift:0.03,gold:0.35,hz:[0xb9c2c4,0.4],top:[0x56708c,0.5],fog:0.9},
  film:{sun:0xffbe85,si:4.9,hemi:0.5,exp:0.97,sat:0.97,con:0.32,warm:0.9,vig:0.55,lift:0.01,gold:0.42,hz:[0xe9c9bd,0.4],top:[0x4f80c0,0.65],fog:1.35}};
const LOOK=LOOKS[new URLSearchParams(location.search).get('look')]??(RICH?LOOKS.film:LOOKS.pastel);   // pastel is the default look: light and airy
const hemi=new THREE.HemisphereLight(0xa9c6ff,0x444444,LOOK.hemi);   // not added to the scene: fill light comes from the sky environment map
const sun=new THREE.DirectionalLight(LOOK.sun,LOOK.si); scene.add(sun,sun.target);
const GOLD=new THREE.Color(0xffcf9a);
const windU={value:0};
function windy(m,amt=0.05,from=1){   // trees and grass sway: shift vertices sideways by height, phase from the instance position
  m.onBeforeCompile=s=>{s.uniforms.uTime=windU;s.vertexShader='uniform float uTime;\n'+s.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\nfloat ph=0.;\n#ifdef USE_INSTANCING\nph=instanceMatrix[3].x*0.13+instanceMatrix[3].z*0.17;\n#endif\nfloat sw=sin(uTime*1.7+ph)*'+amt.toFixed(3)+'*max(0.,position.y-'+from.toFixed(2)+');\ntransformed.x+=sw;transformed.z+=sw*0.5;')};
  m.customProgramCacheKey=()=>'wind'+amt+'/'+from; return m;
}
// flags flutter: the free edge moves most; phase comes from the instance position
const flagMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.8,side:THREE.DoubleSide});
flagMat.onBeforeCompile=s=>{s.uniforms.uTime=windU;s.vertexShader='uniform float uTime;\n'+s.vertexShader.replace('#include <begin_vertex>',
  '#include <begin_vertex>\nfloat ph=0.;\n#ifdef USE_INSTANCING\nph=instanceMatrix[3].x*0.3+instanceMatrix[3].z*0.2;\n#endif\ntransformed.z+=sin(uTime*7.+position.x*5.+ph)*0.1*position.x;')};
flagMat.customProgramCacheKey=()=>'flag';
// gradient sky dome and a ring of far hills; both follow the camera so they always look infinitely far away
const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{uNight:{value:0},top:{value:new THREE.Color()},bottom:{value:new THREE.Color()},sunD:{value:SUN_AT.clone()},glow:{value:new THREE.Color(0xffc68a)},uTime:windU},
  vertexShader:'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  // gradient plus a soft glow and a bright disc around the sun, and soft clouds: noise on a flat cloud deck, warm on the sun side, thinning to the horizon, drifting slowly
  fragmentShader:'uniform float uNight;uniform vec3 top;uniform vec3 bottom;uniform vec3 sunD;uniform vec3 glow;uniform float uTime;varying vec3 d;'+
  'float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}'+
  'float fbm(vec2 p){float v=0.,a=.5;for(int k=0;k<5;k++){v+=a*vn(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}'+
  'void main(){vec3 n=normalize(d);float h=n.y;vec3 c=mix(bottom,top,smoothstep(0.,.5,h));float s=max(dot(n,sunD),0.);c+=glow*(pow(s,8.)*0.35+pow(s,64.)*0.6)+mix(vec3(1.,.95,.85)*4.,vec3(.85,.9,1.)*1.6,uNight)*smoothstep(.9985,.9992,s);'+
  // night: stars, one per few hundred cells of a fine grid over the sky, twinkling a little and fading out near the horizon
  'if(uNight>0.&&h>0.){vec3 q=n*240.,f=fract(q)-.5,g=floor(q);float r=hs(g.xy+g.z*vec2(1.31,7.17));c+=vec3(.9,.95,1.)*step(.9985,r)*smoothstep(.42,.12,length(f))*smoothstep(.04,.3,h)*(.6+.4*sin(uTime*2.+r*900.))*uNight*1.3;}'+
  'if(h>0.){vec2 uv=n.xz/(h+.12)*1.4+vec2(uTime*.006,uTime*.002);float cl=smoothstep(.52,.78,fbm(uv))*smoothstep(0.,.22,h);vec3 cc=mix(bottom,'+(RICH?'vec3(1.,.83,.78),.62':'vec3(1.,.97,.92),.55')+'*(1.-.85*uNight))+glow*pow(s,4.)*.35;c=mix(c,cc,cl*.85*(1.-.3*uNight));}'+
  'gl_FragColor=vec4(c,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'});
const pmrem=new THREE.PMREMGenerator(renderer), envScene=new THREE.Scene(); let envRT=null;
function updateEnvironment(){   // reflections and soft sky light come from the same sky the player sees
  envScene.children.length=0; envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100,32,16),skyMat));
  const ground=new THREE.Mesh(new THREE.CircleGeometry(100,24).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:hemi.groundColor})); ground.position.y=-2; envScene.add(ground);
  envRT?.dispose(); envRT=pmrem.fromScene(envScene,0,0.1,500); scene.environment=envRT.texture;
}
const sky=new THREE.Mesh(new THREE.SphereGeometry(1000,32,16),skyMat); sky.renderOrder=-2; if(LITE)sky.scale.setScalar(ULTRA?0.5:0.75); sky.frustumCulled=false; sky.userData.noAO=true; scene.add(sky);
const hillsMat=new THREE.MeshBasicMaterial({vertexColors:true,fog:false,depthWrite:false,side:RICH?THREE.DoubleSide:THREE.FrontSide}); let hills=null;
// two rings for depth: a pale far range, then a lower, darker near range drawn over it; each fades into the haze at its foot
function makeHills(biome,r,horizon,night){
  if(hills){scene.remove(hills);hills.geometry.dispose();hills.children.forEach(m=>m.geometry.dispose())}
  const pos=[],col=[],N=90, base=new THREE.Color(biome.hills).multiplyScalar(night?0.12:1);
  for(const [R,haze,hk,foot] of [[900,0.5,1,0.9],[640,0.12,0.55,0.75]]){
    const top=base.clone().lerp(horizon,haze), low=top.clone().lerp(horizon,foot), H=[];
    for(let i=0;i<N;i++){
      const a0=i/N*Math.PI*2,a1=(i+1)/N*Math.PI*2, h=()=>(35+r()*55+Math.sin(i*0.4+R)*20)*hk;
      if(biome.blob&&R===900&&!hillH.length)for(let k=0;k<N;){const run=2+Math.floor(r()*5),t=r()<0.55?60+r()*45:18+r()*14;for(let q=0;q<run&&k<N;q++,k++)hillH[k]=t}   // Canyon: runs of equal height read as flat-topped mesas
      const src=R===900?hillH:H, h0=src[i]??=h(), h1=src[(i+1)%N]??=h();
      pos.push(Math.sin(a0)*R,-20,Math.cos(a0)*R, Math.sin(a1)*R,-20,Math.cos(a1)*R, Math.sin(a0)*R,h0,Math.cos(a0)*R,
               Math.sin(a1)*R,-20,Math.cos(a1)*R, Math.sin(a1)*R,h1,Math.cos(a1)*R, Math.sin(a0)*R,h0,Math.cos(a0)*R);
      for(const c of[low,low,top,low,top,top])col.push(c.r,c.g,c.b);
    }
  }
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  hills=new THREE.Mesh(g,hillsMat); hills.renderOrder=-1; hills.scale.setScalar(night?0.42:ULTRA?0.55:LITE?0.8:1); hills.frustumCulled=false; hills.userData.noAO=true; scene.add(hills);
  hillH.length=0;
}
const hillH=[];
const peakMat=RICH?new THREE.ShaderMaterial({side:THREE.DoubleSide,depthWrite:false,fog:false,uniforms:{uHaze:{value:new THREE.Color()},uSun:{value:SUN_AT},uSunC:{value:new THREE.Color(LOOK.sun)},uSnowT:{value:null}},
  vertexShader:'varying vec3 vP,vN;void main(){vP=position;vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform vec3 uHaze,uSun,uSunC;uniform sampler2D uSnowT;varying vec3 vP,vN;void main(){
    vec3 F=normalize(cross(dFdx(vP),dFdy(vP)));if(dot(F,vN)<0.)F=-F;vec3 N=normalize(mix(normalize(vN),F,.65));   // partly flat facets: hard edges between faces
    vec4 a=texture2D(uSnowT,vP.xz/170.),b=texture2D(uSnowT,vP.zx/47.+vP.y/90.),c=texture2D(uSnowT,vec2(vP.x+vP.z,vP.y*1.7)/75.),e=texture2D(uSnowT,vec2(vP.x-vP.z,vP.y*2.6)/31.);
    float sl=N.y;N=normalize(N+vec3(a.r-.5,0.,a.g-.5)*.9+vec3(b.r-.5,0.,b.g-.5)*.9+vec3(c.r-.5,(c.g-.5)*.6,c.r-.5)*1.1+vec3(e.r-.5,(e.g-.5)*.6,.5-e.r)*.9);
    float snow=smoothstep(.4,.47,sl+(a.b-.5)*.25+(c.b-.5)*.5+(e.b-.5)*.35),wood=smoothstep(4.,-4.,vP.y-6.-34.*a.a-16.*b.b);
    vec3 col=mix(vec3(.07,.08,.108)*(.3+1.3*c.b*(.4+1.2*e.b)),vec3(.86,.89,.94),snow);col=mix(col,vec3(.03,.044,.046)*(.5+b.b),wood*.94);
    vec3 lit=vec3(.2,.29,.48)*(.5+.5*N.y)+mix(uSunC,vec3(1.,.8,.62),.4)*max(dot(N,uSun),0.)*1.75;
    gl_FragColor=vec4(mix(col*lit,uHaze,clamp(.17+(10.-vP.y)/95.,.14,.85)),1.);}`}):null;
// ULTRA Alpine: a ring of real ridged mountains, snow on the ledges, bare rock on the steep faces and woods along the foot, lit by the same sun
function makePeaks(horizon,seed){
  const N=960,K=56,no=perlin(seed),pos=[],idx=[],H=new Float32Array((N+1)*K),at=(i,k)=>H[k*(N+1)+(i+N)%N];
  // sharp crests: folded noise is a knife edge wherever it crosses zero, and each finer layer is strongest along the crest above it
  const ridge=(x,z)=>{const wx=no(x*1.3+3,z*1.3)*0.35,wz=no(x*1.3,z*1.3+9)*0.35;let v=0,a=1,f=1,w=1;for(let o=0;o<6;o++){const q=Math.pow(Math.max(0,1-Math.abs(no((x+wx)*f+o*7,(z+wz)*f-o*3))*2.1),1.5);v+=q*a*w;w=clamp(q*1.5,0.12,1);a*=0.48;f*=2.15}return v};
  const R=k=>560+k/(K-1)*420, P=(i,k)=>{const a=i/N*Math.PI*2;return[Math.sin(a)*R(k),Math.cos(a)*R(k)]};
  for(let k=0;k<K;k++)for(let i=0;i<=N;i++){const [x,z]=P(i,k),t=k/(K-1);H[k*(N+1)+i]=-25+Math.pow(t,1.05)*(20+Math.pow(ridge(x/430+5,z/430),1.2)*165)}
  const nor=[],n=new THREE.Vector3(),u=new THREE.Vector3(),v=new THREE.Vector3();
  for(let k=0;k<K;k++)for(let i=0;i<=N;i++){
    const [x,z]=P(i,k),[xa,za]=P(i-1,k),[xb,zb]=P(i+1,k),k0=Math.max(k-1,0),k1=Math.min(k+1,K-1),[xc,zc]=P(i,k0),[xd,zd]=P(i,k1);
    u.set(xb-xa,at(i+1,k)-at(i-1,k),zb-za); v.set(xd-xc,at(i,k1)-at(i,k0),zd-zc); n.crossVectors(v,u).normalize(); if(n.y<0)n.negate();
    pos.push(x,at(i,k),z); nor.push(n.x,n.y,n.z)}
  for(let k=K-2;k>=0;k--)for(let i=0;i<N;i++){const q=k*(N+1)+i;idx.push(q,q+1,q+N+1,q+1,q+N+2,q+N+1)}   // far rows first: they draw without the depth buffer, nearer ridges over farther ones
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));g.setIndex(idx);
  hills.geometry.dispose();hills.geometry=new THREE.BufferGeometry();hills.material=peakMat;
  // 16 slices sharing one set of points, so only the ones you face are drawn
  const SL=16,W1=N/SL;for(let q=0;q<SL;q++){const part=[];for(let k=0;k<K-1;k++)part.push(...idx.slice((k*N+q*W1)*6,(k*N+(q+1)*W1)*6));const m=new THREE.Mesh(share(g,part),peakMat);m.renderOrder=-1;m.userData.noAO=true;hills.add(m)}
peakMat.uniforms.uHaze.value.copy(horizon);
}
sun.castShadow=true; const SHADOW_RES=LITE?1024:quality==='ultra'?4096:2048; sun.shadow.mapSize.set(SHADOW_RES,SHADOW_RES); sun.shadow.bias=-0.0002; sun.shadow.normalBias=0.06;   // normalBias stops striped "shadow acne"
const SHADOW_HALF=LITE?55:90; Object.assign(sun.shadow.camera,{left:-SHADOW_HALF,right:SHADOW_HALF,top:SHADOW_HALF,bottom:-SHADOW_HALF,near:10,far:320});   // LITE: a smaller box near the car at about the same sharpness, half the shadow drawing
const sunDir=SUN_AT.clone(), sunX=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),sunDir).normalize(), sunY=new THREE.Vector3().crossVectors(sunDir,sunX), sunC=new THREE.Vector3();
// below HIGH the sun's shadow is drawn once and reused until the car has moved ~15 m (the car itself gets a soft blob instead)
let sunLast=null;
function placeSun(x,y,z){
  if(!sun.shadow.autoUpdate){if(sunLast&&!sun.shadow.needsUpdate&&Math.hypot(x-sunLast.x,y-sunLast.y,z-sunLast.z)<15)return; sunLast={x,y,z}; sun.shadow.needsUpdate=true}
  // snap the shadow box to whole shadow pixels in the light's view, so shadow edges don't crawl as you drive
  const texel=SHADOW_HALF*2/SHADOW_RES; sunC.set(x,y,z);
  const a=Math.round(sunC.dot(sunX)/texel)*texel, b=Math.round(sunC.dot(sunY)/texel)*texel, c=sunC.dot(sunDir);
  sunC.copy(sunX).multiplyScalar(a).addScaledVector(sunY,b).addScaledVector(sunDir,c);
  sun.target.position.copy(sunC); sun.position.copy(sunC).addScaledVector(sunDir,150);
}
// post-processing: soft contact shading (GTAO) and a gentle bloom on lights and the sun; Q switches quality, and it drops by itself if FPS is low
const composer=new EffectComposer(renderer,new THREE.WebGLRenderTarget(innerWidth,innerHeight,{type:THREE.HalfFloatType,samples:RICH?0:4}));
const quadVS='varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
if(RICH){   // ULTRA: only the 3D scene needs smoothed edges (4 samples a pixel); giving every effect after it such a picture too cost memory and time for nothing
  const ms=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:4}), copy=new ShaderPass({uniforms:{tDiffuse:{value:null}},vertexShader:quadVS,fragmentShader:'uniform sampler2D tDiffuse;varying vec2 vUv;void main(){gl_FragColor=texture2D(tDiffuse,vUv);}'});
  copy.material.uniforms.tDiffuse.value=ms.texture; copy.material.depthTest=copy.material.depthWrite=false;
  composer.addPass({enabled:true,needsSwap:false,renderToScreen:false,setSize(w,h){ms.setSize(w,h)},dispose(){ms.dispose()},render(r,write,read){r.setRenderTarget(ms);r.render(scene,camera);r.setRenderTarget(read);copy.fsQuad.render(r)}});
}else composer.addPass(new RenderPass(scene,camera));
const gtao=new GTAOPass(scene,camera,innerWidth,innerHeight); gtao.blendIntensity=RICH?0.95:0.85;
gtao.updateGtaoMaterial({radius:1.6,distanceExponent:1.4,thickness:0.8,scale:1.0,samples:12});   // smaller radius and thickness: thin things like spectators no longer get a dark wedge cut into them
if(RICH){const full=gtao.setSize;gtao.setSize=function(w,h){full.call(this,Math.ceil(w/2),Math.ceil(h/2))}}   // soft shading looks the same worked out at half size, for a quarter of the pixels
composer.addPass(gtao);
// ULTRA: sunbeams. Bright sky is smeared away from the sun across the picture, so trees and ridges cut shafts into the haze
let raysOn=0, rays=null;
if(RICH){   // gathered at quarter size (they are blurry anyway), then added on top
  const small=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
  const gather=new ShaderPass({uniforms:{tDiffuse:{value:null},uAt:{value:new THREE.Vector2()},uK:{value:0}},vertexShader:quadVS,
    fragmentShader:'uniform sampler2D tDiffuse;uniform vec2 uAt;uniform float uK;varying vec2 vUv;void main(){vec2 d=(uAt-vUv)*.9;float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453),a=0.,w=1.;'+
    'for(int i=0;i<28;i++){vec3 q=texture2D(tDiffuse,vUv+d*(float(i)+j)/28.).rgb;a+=w*clamp(dot(q,vec3(.3,.5,.2))-.95,0.,1.6);w*=.965;}gl_FragColor=vec4(vec3(1.,.72,.46)*a/28.*uK,1.);}'});
  const lay=new ShaderPass({uniforms:{tDiffuse:{value:null}},vertexShader:quadVS,fragmentShader:'uniform sampler2D tDiffuse;varying vec2 vUv;void main(){vec2 o=vec2(1.)/vec2(textureSize(tDiffuse,0));vec3 c=vec3(0.);for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)c+=texture2D(tDiffuse,vUv+o*vec2(x,y)).rgb;gl_FragColor=vec4(c/9.,1.);}'});
  Object.assign(lay.material,{transparent:true,blending:THREE.AdditiveBlending,depthTest:false,depthWrite:false}); lay.material.uniforms.tDiffuse.value=small.texture;
  rays={enabled:false,needsSwap:false,renderToScreen:false,uniforms:gather.material.uniforms,setSize(w,h){small.setSize(Math.ceil(w/4),Math.ceil(h/4))},dispose(){small.dispose()},
    render(r,write,read){gather.material.uniforms.tDiffuse.value=read.texture;r.setRenderTarget(small);gather.fsQuad.render(r);const ac=r.autoClear;r.autoClear=false;r.setRenderTarget(read);lay.fsQuad.render(r);r.autoClear=ac}};
  composer.addPass(rays)}
const rayV=new THREE.Vector3();
function aimRays(){camera.updateMatrixWorld();rayV.copy(SUN_AT).multiplyScalar(500).add(camera.position).applyMatrix4(camera.matrixWorldInverse);const z=-rayV.z;rayV.applyMatrix4(camera.projectionMatrix);const u=rayV.x/2+0.5,v=rayV.y/2+0.5,o=Math.max(Math.abs(rayV.x),Math.abs(rayV.y));
  rays.uniforms.uAt.value.set(u,v);rays.uniforms.uK.value=z>0?raysOn*0.95*clamp((2.2-o)/1.2,0,1):0;rays.enabled=rays.uniforms.uK.value>0}
const bloom=new UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),0.22,0.5,0.95); composer.addPass(bloom);
// speed vignette: past ~50 km/h the outer edge of the frame softens a little and darkens slightly; the middle of the screen stays sharp
const speedBlur=new ShaderPass({uniforms:{tDiffuse:{value:null},uStr:{value:0}},vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform sampler2D tDiffuse;uniform float uStr;varying vec2 vUv;void main(){vec4 c=texture2D(tDiffuse,vUv);if(uStr<=0.){gl_FragColor=c;return;}'+
  'vec2 d=vUv-vec2(.5,.45);float m=smoothstep(.42,.85,length(d*vec2(1.5,1.)));vec4 a=c;for(int i=1;i<6;i++)a+=texture2D(tDiffuse,vUv-d*uStr*m*float(i)/5.);a/=6.;a.rgb*=1.-m*uStr*4.;gl_FragColor=a;}'});
// ULTRA: a longer blur that streams out from the vanishing point; the car and the road ahead stay sharp. The small per-pixel offset hides the steps
if(RICH)speedBlur.material.fragmentShader='uniform sampler2D tDiffuse;uniform float uStr;varying vec2 vUv;void main(){vec4 c=texture2D(tDiffuse,vUv);if(uStr<=0.){gl_FragColor=c;return;}'+
  'vec2 d=vUv-vec2(.5,.56),e=vUv-vec2(.5,.42);float m=smoothstep(.2,.62,length(e*vec2(1.25,1.)));if(m<.004){gl_FragColor=c;return;}float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);vec3 a=vec3(0.);for(int i=0;i<14;i++)a+=min(texture2D(tDiffuse,vUv-d*uStr*2.6*m*(float(i)+j)/14.).rgb,vec3(6.));gl_FragColor=vec4(a/14.,c.a);}';
composer.addPass(speedBlur);
composer.addPass(new OutputPass());
// final grade, so the whole frame reads as one look: gentle contrast curve, warm highlights, cool shadows, soft vignette
const grade=new ShaderPass({uniforms:{tDiffuse:{value:null},uSat:{value:LOOK.sat},uCon:{value:LOOK.con},uWarm:{value:LOOK.warm},uVig:{value:LOOK.vig},uLift:{value:LOOK.lift}},vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform sampler2D tDiffuse;uniform float uSat,uCon,uWarm,uVig,uLift;varying vec2 vUv;void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,uSat);c=mix(c,c*c*(3.-2.*c),uCon);c=uLift+c*(1.-uLift);'+
  'c+=(vec3(.03,.012,-.025)*l+vec3(-.01,.004,.02)*(1.-l))*uWarm;vec2 q=vUv-.5;c*=1.-dot(q,q)*uVig;gl_FragColor=vec4(clamp(c,0.,1.),1.);}'}); composer.addPass(grade);
if(LITE)composer.setSize(1,1);   // LITE/MINIMUM never use the effects: keep their buffers tiny (built-in graphics take this memory from the computer's RAM)
let blobShadow=null;
function carShadow(){if(!blobShadow)return;const hi=isHi();carRoot.traverse(o=>{if(o.isMesh&&o!==blobShadow&&!shafts.includes(o))o.castShadow=hi});blobShadow.visible=!hi;sun.shadow.autoUpdate=hi;sun.shadow.needsUpdate=true}
function setQuality(q){store.set('quality',q);if(q!==quality&&(LITE||q==='lite'||q==='minimum'||q==='ultra'||quality==='ultra')){const u=new URL(location);u.searchParams.delete('gfx');location.href=u;return}   // LITE changes how the stage is built, so reload
  quality=q;gtao.enabled=bloom.enabled=isHi();beam.castShadow=beam.visible&&isHi();carShadow();applyRes()}
// dynamic resolution: when racing is slow, draw fewer pixels (down to 60%) and creep back up when there is room; the HUD is not affected
let resScale=1;
function applyRes(){renderer.setPixelRatio((ULTRA?0.7:Math.min(devicePixelRatio,quality==='ultra'?2:quality==='high'||TOUCH?1.5:1))*resScale);resize()}
// ULTRA: swap the physically based materials for simple Lambert ones (same colours, textures and wind sway); the Color objects are shared so colour changes still apply
const liteMat=new WeakMap();
function liteMats(){scene.traverse(o=>{if(!o.material)return;const sw=m=>{if(!m.isMeshStandardMaterial)return m;let l=liteMat.get(m);if(!l){l=new THREE.MeshLambertMaterial();
  for(const k of['name','color','map','vertexColors','side','transparent','opacity','emissive','emissiveMap','emissiveIntensity','alphaTest','depthWrite','fog','flatShading','polygonOffset','polygonOffsetFactor','polygonOffsetUnits','onBeforeCompile'])l[k]=m[k];liteMat.set(m,l)}return l};
  o.material=Array.isArray(o.material)?o.material.map(sw):sw(o.material)})}
const amb=new THREE.AmbientLight(0xffffff,0.6); if(ULTRA){hemi.intensity+=0.7;scene.add(hemi,amb)}   // Lambert can't use the sky reflections, so it needs this fill light
function resize(){renderer.setSize(innerWidth,innerHeight);if(!LITE){composer.setPixelRatio(renderer.getPixelRatio());composer.setSize(innerWidth,innerHeight)}camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();if(state==='editor')drawEditor()}
addEventListener('resize',resize);
const mat=c=>new THREE.MeshStandardMaterial({color:c,roughness:0.8});
const vmat=(c,vc,two)=>new THREE.MeshStandardMaterial({color:c,vertexColors:vc,roughness:0.8,side:two?THREE.DoubleSide:THREE.FrontSide});   // for Blender props that carry baked shading
// fine surface detail: a tiling speckle texture that multiplies the vertex colours of grass, gravel and tarmac
function detailTexture(seed,dots,size,contrast){
  const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d'),r=rngFrom(seed);
  g.fillStyle='#e6e6e6';g.fillRect(0,0,256,256);
  for(let i=0;i<dots;i++){const v=Math.floor(230+(r()-0.55)*contrast),x=r()*256,y=r()*256,s=size*(0.4+r());g.fillStyle=`rgb(${v},${v},${v})`;
    for(const ox of[0,-256,256])for(const oy of[0,-256,256]){g.beginPath();g.ellipse(x+ox,y+oy,s,s*(0.5+r()*0.6),r()*3,0,7);g.fill()}}
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;
}
const grassTex=detailTexture('grass',2600,1.6,90), gravelTex=detailTexture('gravel',1800,2.2,120);
// ---------- ULTRA snow ----------
// one tiling texture holds the snow's relief: slope in x and z (red, green), height (blue) and broad patches (alpha). Two sizes of it, one turned, never line up, so no repeat shows
function snowTexture(){
  const S=256,h=new Float32Array(S*S),b=new Float32Array(S*S),rn=rngFrom('snow'),sm=t=>t*t*(3-2*t);
  const layer=(out,cells,amp)=>{const g=Float32Array.from({length:cells*cells},()=>rn());for(let y=0;y<S;y++)for(let x=0;x<S;x++){const u=x/S*cells,v=y/S*cells,i=Math.floor(u),j=Math.floor(v),a=sm(u-i),c=sm(v-j),i1=(i+1)%cells,j1=(j+1)%cells;
    out[y*S+x]+=amp*((g[j*cells+i]*(1-a)+g[j*cells+i1]*a)*(1-c)+(g[j1*cells+i]*(1-a)+g[j1*cells+i1]*a)*c)}};
  layer(h,8,0.45);layer(h,17,0.28);layer(h,37,0.16);layer(h,80,0.08);layer(b,4,0.55);layer(b,9,0.3);layer(b,21,0.15);
  const d=new Uint8Array(S*S*4),B=v=>clamp(Math.round(v*255),0,255);
  for(let y=0;y<S;y++)for(let x=0;x<S;x++){const q=y*S+x,gx=h[y*S+(x+1)%S]-h[y*S+(x+S-1)%S],gz=h[((y+1)%S)*S+x]-h[((y+S-1)%S)*S+x];d[q*4]=B(0.5+gx*5);d[q*4+1]=B(0.5+gz*5);d[q*4+2]=B(h[q]);d[q*4+3]=B(b[q])}
  const t=new THREE.DataTexture(d,S,S);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true;return t;
}
const snowT=RICH?snowTexture():null; if(RICH)peakMat.uniforms.uSnowT.value=snowT;
const snowU=RICH?{uSnowT:{value:snowT},uSunW:{value:SUN_AT},uDay:{value:1}}:null;
// adds relief, icy patches and light through the snow to a ground material. ruts: the road, which carries its own snow amount and the distance to each wheel track
function snowy(m,ruts){
  m.defines={...m.defines,...(ruts?{RUTS:''}:{})}; m.customProgramCacheKey=()=>'snowy'+!!ruts;
  m.onBeforeCompile=s=>{Object.assign(s.uniforms,snowU);
    s.vertexShader='varying vec3 vWp;\n#ifdef RUTS\nattribute vec4 aRut;attribute float aSnow;varying vec4 vRut;varying float vSn;\n#endif\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;\n#ifdef RUTS\nvRut=aRut;vSn=aSnow;\n#endif');
    s.fragmentShader=`uniform sampler2D uSnowT;uniform vec3 uSunW;uniform float uDay;varying vec3 vWp;float sN,sIce,sRut,sFar,sNear,sSl;vec4 sA,sB,sC;\n#ifdef RUTS\n#define SOFT .6\n#define ROCK 1.\nvarying vec4 vRut;varying float vSn;
void track(float x,float k){float a=abs(x),u=clamp((a-.16)/.13,0.,1.),l=(a-.4)/.1;sRut=max(sRut,(1.-u*u*(3.-2.*u))*k);sSl+=sign(x)*(6.*u*(1.-u)-1.1*l*exp(-l*l))*k;}\n#else\n#define SOFT .75\n#define ROCK 0.\n#endif\n`+s.fragmentShader
    .replace('#include <map_fragment>',`
      sA=texture2D(uSnowT,vWp.xz/6.); sB=texture2D(uSnowT,mat2(.8,.6,-.6,.8)*vWp.xz/23.); sC=texture2D(uSnowT,mat2(.6,-.8,.8,.6)*vWp.xz/1.9); float big=texture2D(uSnowT,vWp.zx/61.).a;
      float dist=distance(cameraPosition,vWp); sFar=smoothstep(150.,20.,dist); sNear=smoothstep(45.,8.,dist); sRut=0.; sSl=0.; sIce=0.;
      #ifdef RUTS
      sN=smoothstep(.2,.8,vSn);
      if(vRut.x<8.){float c=vRut.x+.95, w=(sB.a-.5)*.5, w2=(big-.5)*2.2;
        track(vRut.x+w*.15,1.); track(vRut.y+w*.15,1.);
        float k2=smoothstep(.36,.5,texture2D(uSnowT,vWp.xz/97.).a), k3=smoothstep(.4,.52,texture2D(uSnowT,vWp.zx/83.+.4).a);
        track(c-.95-1.9-w2+w*.3,k2*.75); track(c+.95-1.9-w2+w*.3,k2*.75); track(c-.95+2.5+w2+w*.3,k3*.7); track(c+.95+2.5+w2+w*.3,k3*.7);
        sRut*=sN; sSl*=sN; sIce=smoothstep(.57,.66,big*.6+sB.a*.4)*step(.99,vSn);}
      #else
      sN=smoothstep(.36,.5,dot(vColor.rgb,vec3(.333))+(sB.b-.5)*.55+(sA.b-.5)*.3);
      #endif
      diffuseColor.rgb*=mix(texture2D(map,vMapUv).rgb,vec3(.8),sN);
      diffuseColor.rgb=mix(vec3(.55,.56,.62)*(.35+1.1*sA.b*sC.b+.5*sB.a),diffuseColor.rgb,max(sN,ROCK));`)
    .replace('#include <color_fragment>',`#include <color_fragment>
      diffuseColor.rgb*=mix(1.,.72+.34*sA.b+.2*(sB.b-.5)+.42*(sC.b-.5)*sNear,sN);
      // the floor of a track is packed, dirty and half ice
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.15,.185)*(.55+.9*sA.b+.5*(sC.b-.5)),sRut*(.5+.5*smoothstep(.35,.6,sA.a*.5+sB.b*.5)));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.24,.36,.48),sIce*.5);`)
    .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=mix(roughnessFactor,mix(.9,.6,sA.b),sN); roughnessFactor=mix(roughnessFactor,.34+.3*sC.b,sRut*.8); roughnessFactor=mix(roughnessFactor,.14+.15*sC.b,sIce);`)
    .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      {vec2 g=(sA.rg-.5)*SOFT; vec2 gb=mat2(.8,-.6,.6,.8)*(sB.rg-.5)*.4, gc=mat2(.6,.8,-.8,.6)*(sC.rg-.5)*.8*sNear; g=((g+gc)*(1.-.8*sIce)*mix(.45,1.,sFar)+gb)*mix(2.6*(1.-ROCK),1.,sN);
      #ifdef RUTS
      g+=vRut.zw*sSl*.75*sFar;   // the walls of each track and the lip pushed up beside it
      #endif
      normal=normalize(normal-mat3(viewMatrix)*vec3(g.x,0.,g.y));}`)
    .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
      // light through the snow: it brightens towards the sun, creeps round edges turned away from it, and shade fills with blue
      {vec3 V=normalize(cameraPosition-vWp), Nw=normalize((vec4(normal,0.)*viewMatrix).xyz); float back=pow(max(dot(-V,normalize(vec3(uSunW.x,0.,uSunW.z))),0.),3.), nl=dot(Nw,uSunW);
      float wrap=max((nl+.45)/1.45,0.)-max(nl,0.);
      reflectedLight.directDiffuse*=1.+sN*uDay*back*vec3(.35,.22,.1);
      reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.66,.86,1.02),sN*uDay);
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.,.66,.5)*wrap*(.14+.3*back)*sN*uDay*(1.-sIce);}`)};
  return m;
}
// soften a primitive: nudge its vertices by smooth noise, weld seams and recompute smooth normals
function organic(geo,amt,seed){
  geo.deleteAttribute('uv'); geo.deleteAttribute('normal'); geo=mergeVertices(geo,1e-3); const p=geo.attributes.position;
  for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),n=Math.sin(x*3.1+seed)*Math.cos(y*2.7+seed*1.3)*Math.sin(z*3.3+seed*0.7);p.setXYZ(i,x*(1+n*amt),y*(1+n*amt*0.6),z*(1+n*amt))}
  geo.computeVertexNormals(); return geo;
}
// one flat vertex colour for a whole geometry, so merged parts can take different shades of the instance colour
const tintGeo=(g,k)=>{g.setAttribute('color',new THREE.Float32BufferAttribute(new Array(g.attributes.position.count*3).fill(k),3));return g};
const JACKETS=[0x2d4a6b,0x3d5a3a,0xb5452f,0xd98a2b,0x5b5f66,0xd9c24a,0x1f2226,0x8a3b4a];   // muted outdoor clothing
// darken a geometry toward its base (cheap baked occlusion for foliage)
function shadeByHeight(geo,y0,y1,dark=0.55){geo=geo.index?geo:geo;const p=geo.attributes.position,c=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){const k=dark+(1-dark)*clamp((p.getY(i)-y0)/(y1-y0),0,1);c[i*3]=c[i*3+1]=c[i*3+2]=k}geo.setAttribute('color',new THREE.BufferAttribute(c,3));return geo}

// the version tag on this script's link (index.html) is passed to the models too, so a new release never mixes with cached old files
const VER=new URL(import.meta.url).search;
// trees and grass modelled in Blender (tools/build_scenery.py); if the file fails to load, the code-built ones are used
// the packed car stores positions and normals as 16-bit numbers (tools/slim_glb.mjs --qpos --qnorm); q = centre and half-size
function unpack(o){const g=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone(),q=o.userData.q??[0,0,0,1,1,1];
  for(const [k,on] of[['position',1],['normal',0]]){const a=g.attributes[k];if(!a||a.array instanceof Float32Array&&!a.isInterleavedBufferAttribute)continue;const f=new Float32Array(a.count*3);for(let i=0;i<a.count;i++)for(let c=0;c<3;c++)f[i*3+c]=on?q[c]+a.getComponent(i,c)*q[c+3]:a.getComponent(i,c);g.setAttribute(k,new THREE.BufferAttribute(f,3))}
  return g}
const loadGlb=n=>(window.skidPre?.[n]??fetch('models/'+n+'.glb'+VER).then(r=>r.ok?r.arrayBuffer():Promise.reject(Error(r.status)))).then(b=>new GLTFLoader().parseAsync(b,''));
const scenery=await loadGlb('scenery').catch(e=>{console.warn('scenery models not loaded, using the built-in ones',e);return null});
// leaf normals point out from the crown (half and half with the real ones), so a tree lights like one soft mass, not a pile of facets; grass normals point up so it blends into the ground
function sceneryGeo(name,how){
  const m=scenery?.scene.getObjectByName(name); if(!m)return null;
  const g=new THREE.BufferGeometry(), p0=m.geometry.attributes.position, q=m.userData.q??[0,0,0,1,1,1], p=new THREE.BufferAttribute(new Float32Array(p0.count*3),3), c=m.geometry.attributes.color, col=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++)for(let k=0;k<3;k++)col[i*3+k]=c.getComponent(i,k);
  // positions are stored as 16-bit numbers to halve the download (tools/slim_glb.mjs --qpos): q = centre and half-size
  for(let i=0;i<p.count;i++)p.setXYZ(i,q[0]+p0.getX(i)*q[3],q[1]+p0.getY(i)*q[4],q[2]+p0.getZ(i)*q[5]);
  g.setAttribute('position',p); g.setAttribute('color',new THREE.BufferAttribute(col,3)); g.setIndex(m.geometry.index.clone()); g.computeVertexNormals();
  if(how){g.computeBoundingBox();const ctr=g.boundingBox.getCenter(new THREE.Vector3()),n=g.attributes.normal,v=new THREE.Vector3(),w=new THREE.Vector3();
    for(let i=0;i<p.count;i++){if(how==='up')v.set(0,1,0);else v.fromBufferAttribute(p,i).sub(ctr).multiply(w.set(1,0.7,1)).normalize().add(w.fromBufferAttribute(n,i)).normalize();n.setXYZ(i,v.x,v.y,v.z)}}
  return g;
}
const LOD_D=quality==='ultra'?320:180;   // metres from the car (not the camera: the intro camera starts far off, and the cached shadow must still get the near trees)
let stage=null, track=null, obstacles=new Map(), fogTiles=[], lodPairs=[];   // fogTiles: scenery tiles skipped when wholly inside the fog (they'd draw as pure fog colour)
const MUD=new THREE.Color(0x4a4434), SAND=new THREE.Color(0xe9c99a), REDROCK=new THREE.Color(0x9a4a2a);   // Canyon ground: pale sand and deep red sandstone
const sharedMat=new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:1});
// ---------- ULTRA drawing: only what you can see, no finer than you can see ----------
// a geometry that uses another one's points but only some of its triangles
function share(g,index){const h=new THREE.BufferGeometry();for(const k in g.attributes)h.setAttribute(k,g.attributes[k]);h.setIndex(index);
  const p=g.attributes.position,b=[1e9,1e9,1e9,-1e9,-1e9,-1e9];for(const i of index)for(let k=0;k<3;k++){const v=p.array[i*3+k];if(v<b[k])b[k]=v;if(v>b[k+3])b[k+3]=v}
  h.boundingSphere=new THREE.Sphere(new THREE.Vector3((b[0]+b[3])/2,(b[1]+b[4])/2,(b[2]+b[5])/2),Math.hypot(b[3]-b[0],b[4]-b[1],b[5]-b[2])/2);return h}
// a rougher copy of a model for the distance: points in the same small cube become one, and triangles that collapse are dropped
function rough(geo,cells){
  if(!geo)return null; geo.computeBoundingBox(); const b=geo.boundingBox,sz=b.getSize(new THREE.Vector3()),c=Math.max(sz.x,sz.y,sz.z)/cells,p=geo.attributes.position,cl=geo.attributes.color,n=p.count,key=new Map(),to=new Int32Array(n),P=[],C=[],W=[];
  for(let i=0;i<n;i++){const k=Math.round((p.getX(i)-b.min.x)/c)+','+Math.round((p.getY(i)-b.min.y)/c)+','+Math.round((p.getZ(i)-b.min.z)/c);let q=key.get(k);if(q===undefined){key.set(k,q=W.length);P.push(0,0,0);C.push(0,0,0);W.push(0)}
    to[i]=q;W[q]++;P[q*3]+=p.getX(i);P[q*3+1]+=p.getY(i);P[q*3+2]+=p.getZ(i);if(cl){C[q*3]+=cl.getX(i);C[q*3+1]+=cl.getY(i);C[q*3+2]+=cl.getZ(i)}}
  for(let q=0;q<W.length;q++)for(let k=0;k<3;k++){P[q*3+k]/=W[q];C[q*3+k]/=W[q]}
  const I=[],seen=new Set(),m=geo.index?geo.index.count:n,at=i=>to[geo.index?geo.index.getX(i):i];
  for(let i=0;i<m;i+=3){const x=at(i),y=at(i+1),z=at(i+2);if(x===y||y===z||x===z)continue;const k=[x,y,z].sort((u,v)=>u-v).join();if(seen.has(k))continue;seen.add(k);I.push(x,y,z)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));if(cl)g.setAttribute('color',new THREE.Float32BufferAttribute(C,3));g.setIndex(I);g.computeVertexNormals();return g}
// a field holds every copy of one kind of thing (rocks, grass, pines, people). Each frame it works out which are in view, near enough to matter and
// not behind a hill, and at what detail; those go into buffers that are reused, and each detail level is one draw call
const fields=[], viewF=new THREE.Frustum(), viewM=new THREE.Matrix4(); let mirY=null;
const sees=(x,y,z,r)=>{const P=viewF.planes;for(let i=0;i<6;i++){const p=P[i],n=p.normal;if(n.x*x+n.y*y+n.z*z+p.constant<-r)return false}return true};
// levels: [[model, use it up to this many metres], ...]; the last one may be Infinity. opt.range: how far a copy shows, in its own sizes; opt.hop: spectators
function field(levels,material,list,cast,opt={}){
  levels=levels.filter(l=>l[0]); if(!list.length||!levels.length)return null;
  const n=list.length, d=firO, g0=levels[0][0]; g0.computeBoundingSphere(); const bs=g0.boundingSphere, rad=bs.radius, off=bs.center.y;
  const cells=new Map(); for(const t of list){const k=Math.floor(t.x/40)+','+Math.floor(t.z/40);let c=cells.get(k);if(!c)cells.set(k,c=[]);c.push(t)}
  const f={mat:new Float32Array(n*16),col:new Float32Array(n*3),pos:new Float32Array(n*4),far:new Float32Array(n),ph:opt.hop?new Float32Array(n):null,cells:[],cast,levels:[]}; let i=0;
  for(const c of cells.values()){const cell={a:i,b:0,x:0,y:0,z:0,r:0,far:0};let x0=1e9,y0=1e9,z0=1e9,x1=-1e9,y1=-1e9,z1=-1e9,R=0;
    for(const t of c){const sx=t.sx??t.s,sy=t.sy??t.s,sz=t.sz??t.s,m=Math.max(sx,sy,sz);d.position.set(t.x,t.y,t.z);d.rotation.set(t.rx||0,t.ry,0);d.scale.set(sx,sy,sz);d.updateMatrix();d.matrix.toArray(f.mat,i*16);
      f.col[i*3]=t.c?.r??1;f.col[i*3+1]=t.c?.g??1;f.col[i*3+2]=t.c?.b??1;const y=t.y+off*sy,r=rad*m+Math.hypot(bs.center.x,bs.center.z)*m;f.pos[i*4]=t.x;f.pos[i*4+1]=y;f.pos[i*4+2]=t.z;f.pos[i*4+3]=r;f.far[i]=opt.metres??r*(opt.range??320);if(f.ph)f.ph[i]=t.ph||0;
      x0=Math.min(x0,t.x);x1=Math.max(x1,t.x);y0=Math.min(y0,y);y1=Math.max(y1,y);z0=Math.min(z0,t.z);z1=Math.max(z1,t.z);R=Math.max(R,r);cell.far=Math.max(cell.far,f.far[i]);i++}
    cell.b=i;cell.x=(x0+x1)/2;cell.y=(y0+y1)/2;cell.z=(z0+z1)/2;cell.top=y1+R;cell.r=Math.hypot(x1-x0,y1-y0,z1-z0)/2+R;f.cells.push(cell)}
  const color=opt.plain!==true;
  for(const [geo,upTo] of levels){const m=new THREE.InstancedMesh(geo,material,n);m.instanceMatrix.usage=35048;if(color){m.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(n*3),3);m.instanceColor.usage=35048}
    m.castShadow=!!cast;m.receiveShadow=true;m.frustumCulled=false;m.count=0;m.userData.noAO=!!opt.noAO||!cast;m.userData.noMir=!!opt.noMir;if(opt.depth)m.customDepthMaterial=opt.depth;stage.add(m);f.levels.push({m,upTo,c:0})}
  f.shrink=!opt.metres; fields.push(f); return f;
}
// is a spot hidden by the land? three lines of sight, to the middle and both sides of its top, must all run into a hill
function behindHill(x,y,z,r){
  const c=camera.position,dx=x-c.x,dz=z-c.z,D=Math.hypot(dx,dz),ux=dz/D*r,uz=-dx/D*r,G=track.groundY; if(!G||c.y>y+25)return false;
  for(let q=-1;q<=1;q++){const ex=dx+ux*q,ez=dz+uz*q,n=Math.min(14,Math.ceil(D/14));let hit=false;for(let k=1;k<n;k++){const t=k/n*(1-r/D);if(G(c.x+ex*t,c.z+ez*t)>c.y+(y-c.y)*t+1.2){hit=true;break}}if(!hit)return false}
  return true}
function updateFields(now){
  viewF.setFromProjectionMatrix(viewM.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const cx=camera.position.x,cz=camera.position.z,fog=(scene.fog?.far??1e9),sunOn=sun.castShadow,S=SUN_AT;
  // something out of view still counts if its shadow falls into view
  const inShadow=(x,y,z,r)=>{const L=r*9;for(let k=1;k<=6;k++){const t=L*k/6;if(sees(x-S.x*t,y-S.y*t,z-S.z*t,r+L/12))return true}return false};
  for(const f of fields){
    for(const l of f.levels)l.c=0;
    for(const c of f.cells){const D=Math.hypot(c.x-cx,c.z-cz)-c.r;if(D>fog||D>c.far)continue;
      const near=f.cast&&sunOn&&D<150;
      if(!sees(c.x,c.y,c.z,c.r)&&!(mirY!==null&&sees(c.x,2*mirY-c.y,c.z,c.r))&&!(near&&inShadow(c.x,c.y,c.z,c.r)))continue;
      if(D>90&&!near&&behindHill(c.x,c.top,c.z,c.r))continue;
      for(let i=c.a;i<c.b;i++){const x=f.pos[i*4],y=f.pos[i*4+1],z=f.pos[i*4+2],r=f.pos[i*4+3],d=Math.hypot(x-cx,z-cz),far=f.far[i];if(d>=far)continue;
        if(!sees(x,y,z,r)&&!(mirY!==null&&sees(x,2*mirY-y,z,r))&&!(near&&inShadow(x,y,z,r)))continue;
        let l=null;for(const q of f.levels)if(d<q.upTo*(f.shrink?Math.max(1,r):1)){l=q;break}if(!l)continue;
        const A=l.m.instanceMatrix.array,o=l.c*16,s=i*16;for(let k=0;k<16;k++)A[o+k]=f.mat[s+k];
        if(f.shrink&&d>far*0.8){const k=(far-d)/(far*0.2);for(let q=0;q<11;q++)A[o+q]*=k}   // small things sink away at their limit instead of blinking out
        if(f.ph&&Math.hypot(x-car.x,z-car.z)<55)A[o+13]+=Math.max(0,Math.sin(now*9+f.ph[i]))*0.35;   // people near the car jump up and down
        if(l.m.instanceColor){const C=l.m.instanceColor.array;C[l.c*3]=f.col[i*3];C[l.c*3+1]=f.col[i*3+1];C[l.c*3+2]=f.col[i*3+2]}
        l.c++}}
    for(const l of f.levels){const m=l.m;m.count=l.c;m.visible=l.c>0;if(!l.c)continue;m.instanceMatrix.clearUpdateRanges();m.instanceMatrix.addUpdateRange(0,l.c*16);m.instanceMatrix.needsUpdate=true;if(m.instanceColor){m.instanceColor.clearUpdateRanges();m.instanceColor.addUpdateRange(0,l.c*3);m.instanceColor.needsUpdate=true}}
  }
  for(const b of bankLods){const near=Math.hypot(b.x-cx,b.z-cz)<85;b.hi.visible=near;b.lo.visible=!near}
}
const bankLods=[];
// cut a big ground mesh into tiles that share its points, so the ones out of view or outside the shadow box are skipped
function tile(mesh,size){
  const g=mesh.geometry,p=g.attributes.position.array,I=g.index.array,T=new Map();
  for(let i=0;i<I.length;i+=3){const k=Math.floor((p[I[i]*3]+p[I[i+1]*3]+p[I[i+2]*3])/3/size)*4096+Math.floor((p[I[i]*3+2]+p[I[i+1]*3+2]+p[I[i+2]*3+2])/3/size);let a=T.get(k);if(!a)T.set(k,a=[]);a.push(I[i],I[i+1],I[i+2])}
  for(const a of T.values()){const m=new THREE.Mesh(share(g,a),mesh.material);m.castShadow=mesh.castShadow;m.receiveShadow=mesh.receiveShadow;m.renderOrder=mesh.renderOrder;m.name=mesh.name;m.userData.solo=true;stage.add(m)}
  stage.remove(mesh)}
// signs, posts, arches and tents: their pictures go on one shared sheet and their shapes into one mesh (two with the metal), instead of a draw call for each piece
function batchProps(){
  stage.updateMatrixWorld(true); const pick=[], maps=new Map();
  stage.traverse(o=>{if(!o.isMesh||o.isInstancedMesh||o.userData.solo)return;const M=[].concat(o.material);
    if(!M.every(m=>m.type==='MeshStandardMaterial'&&!m.transparent&&!m.polygonOffset&&!Object.hasOwn(m,'onBeforeCompile')&&(!m.map||(m.map.image instanceof HTMLCanvasElement&&m.map.wrapS!==THREE.RepeatWrapping))))return;
    pick.push(o);for(const m of M)if(m.map)maps.set(m.map.image,null)});
  if(!pick.length)return;
  const AW=2048,pad=8;let ax=32,ay=0,row=32;const pics=[...maps.keys()].sort((a,b)=>b.height-a.height);
  for(const c of pics){if(ax+c.width+pad*2>AW){ax=0;ay+=row;row=0}maps.set(c,[ax+pad,ay+pad]);ax+=c.width+pad*2;row=Math.max(row,c.height+pad*2)}
  const AH=THREE.MathUtils?.ceilPowerOfTwo?.(ay+row)??2**Math.ceil(Math.log2(ay+row)), cv=document.createElement('canvas');cv.width=AW;cv.height=AH;const cx=cv.getContext('2d');cx.fillStyle='#fff';cx.fillRect(0,0,32,32);
  for(const [c,[x,y]] of maps){cx.drawImage(c,x-pad/2,y-pad/2,c.width+pad,c.height+pad);cx.drawImage(c,x,y)}
  const sheet=new THREE.CanvasTexture(cv);sheet.colorSpace=THREE.SRGBColorSpace;sheet.anisotropy=8;
  const out=[0,1].map(()=>({p:[],n:[],u:[],c:[]})), N3=new THREE.Matrix4(), v=new THREE.Vector3();
  for(const o of pick){const g=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone();g.applyMatrix4(o.matrixWorld);const P=g.attributes.position,Q=g.attributes.normal,U=g.attributes.uv,C=g.attributes.color,groups=Array.isArray(o.material)?g.groups:[{start:0,count:P.count,materialIndex:0}];
    for(const q of groups){const m=[].concat(o.material)[q.materialIndex],w=out[m.metalness>0.3?1:0],pic=m.map?.image,at=pic&&maps.get(pic);
      for(let i=q.start;i<Math.min(q.start+q.count,P.count);i++){w.p.push(P.getX(i),P.getY(i),P.getZ(i));w.n.push(Q.getX(i),Q.getY(i),Q.getZ(i));
        if(at)w.u.push((at[0]+U.getX(i)*pic.width)/AW,1-(at[1]+(1-U.getY(i))*pic.height)/AH);else w.u.push(12/AW,1-12/AH);
        const k=m.vertexColors&&C;w.c.push(m.color.r*(k?C.getX(i):1),m.color.g*(k?C.getY(i):1),m.color.b*(k?C.getZ(i):1))}}
    g.dispose();o.geometry.dispose();o.parent.remove(o)}
  out.forEach((w,metal)=>{if(!w.p.length)return;const g=new THREE.BufferGeometry();for(const [k,a,n] of[['position',w.p,3],['normal',w.n,3],['uv',w.u,2],['color',w.c,3]])g.setAttribute(k,new THREE.Float32BufferAttribute(a,n));
    const m=new THREE.Mesh(g,new THREE.MeshStandardMaterial({map:sheet,vertexColors:true,side:THREE.DoubleSide,roughness:metal?0.35:0.72,metalness:metal?0.7:0}));m.castShadow=m.receiveShadow=true;m.name='props';stage.add(m)});
}
// ---------- ULTRA lakes ----------
// planar reflection: when a lake is in view, the scene is drawn once more from below its surface and laid over the water
const lakes=[], mirU=RICH?{uMir:{value:null},uRes:{value:new THREE.Vector2()},uSnowT:snowU.uSnowT,uTime:windU}:null, mirCam=new THREE.PerspectiveCamera(), mirF=new THREE.Frustum(), mirM=new THREE.Matrix4(), mirB=new THREE.Sphere(); let mirRT=null;
function mirrored(w,p,ice){
  const on={value:0}, m=w.material=new THREE.MeshStandardMaterial({color:ice?0x35505c:0x223c40,roughness:0.12}); w.userData={r:p.r,on};
  m.customProgramCacheKey=()=>'lake'+ice; m.onBeforeCompile=s=>{Object.assign(s.uniforms,mirU,{uOn:on});
    s.vertexShader='varying vec3 vWp;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader='uniform sampler2D uMir,uSnowT;uniform vec2 uRes;uniform float uOn,uTime;varying vec3 vWp;float dust;vec4 lA,lB;\n'+s.fragmentShader
    .replace('#include <color_fragment>',`#include <color_fragment>
      lA=texture2D(uSnowT,vWp.xz/31.);lB=texture2D(uSnowT,vWp.zx/7.+uTime*${ice?'0.':'.006'});
      dust=${ice?'smoothstep(.6,.72,lA.a*.65+lB.b*.35)':'0.'};diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.8,.85,.92),dust*.85);`)
    .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.9,dust);')
    .replace('#include <opaque_fragment>',`{vec3 V=normalize(cameraPosition-vWp);float f=pow(1.-max(V.y,0.),4.);vec2 uv=gl_FragCoord.xy/uRes;uv.y=1.-uv.y;uv+=(lB.rg-.5)*vec2(.012,.03)+(lA.rg-.5)*vec2(.006,.012);
      outgoingLight=mix(outgoingLight,texture2D(uMir,uv).rgb*vec3(.74,.8,.88),uOn*(.4+.55*f)*(1.-dust));}
      #include <opaque_fragment>`)};
  return w}
function drawMirror(){
  let best=null,bd=190; mirF.setFromProjectionMatrix(mirM.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  for(const w of lakes){w.userData.on.value=0;const r=w.userData.r,d=Math.hypot(camera.position.x-w.position.x,camera.position.z-w.position.z)-r;mirB.center.copy(w.position);mirB.radius=r*1.3;if(d<bd&&camera.position.y>w.position.y+0.2&&d<(scene.fog?.far??1e9)&&mirF.intersectsSphere(mirB)){bd=d;best=w}}
  mirY=best?best.position.y:null; if(!best)return;
  renderer.getDrawingBufferSize(mirU.uRes.value); const W2=Math.round(mirU.uRes.value.x*0.6),H2=Math.round(mirU.uRes.value.y*0.6);
  if(!mirRT)mirU.uMir.value=(mirRT=new THREE.WebGLRenderTarget(W2,H2,{type:THREE.HalfFloatType})).texture; else if(mirRT.width!==W2||mirRT.height!==H2)mirRT.setSize(W2,H2);
  // the camera flipped in the water, then flipped upright again so surfaces keep facing the right way; the lake shader turns the picture back
  const h=best.position.y; mirCam.matrixWorldAutoUpdate=false; mirCam.projectionMatrix.copy(camera.projectionMatrix); mirCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
  mirCam.matrixWorld.set(1,0,0,0, 0,-1,0,2*h, 0,0,1,0, 0,0,0,1).multiply(camera.matrixWorld).multiply(mirM.makeScale(1,-1,1)); mirCam.matrixWorldInverse.copy(mirCam.matrixWorld).invert();
  const au=renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate=false; for(const w of lakes)w.visible=false;
  const off=[], uR=firU.uR.value; scene.traverse(o=>{if(o.userData.noMir&&o.visible){o.visible=false;off.push(o)}}); firU.uR.value=0;   // in the water every pine is its flat picture
  renderer.setRenderTarget(mirRT); renderer.clear(); renderer.render(scene,mirCam); renderer.setRenderTarget(null);
  for(const w of lakes)w.visible=true; for(const o of off)o.visible=true; firU.uR.value=uR; renderer.shadowMap.autoUpdate=au; best.userData.on.value=1;
}
// ---------- ULTRA pines ----------
// each branch is a card with a drawn spray of needles; past ~100 m a picture of the same tree on three crossed cards stands in for it
const FIR_H=14, firU={uMid:{value:new THREE.Vector2(1e9,1e9)},uR:{value:0},uTime:windU,uSunW:{value:SUN_AT}}, firs={kit:{}}, FIR_R=125;
function firKit(frost){
  if(firs.kit[frost])return firs.kit[frost];
  const cw=512,ch=256,c=document.createElement('canvas');c.width=cw;c.height=ch;const g=c.getContext('2d',{willReadFrequently:true}),rn=rngFrom('fir'+frost);g.lineCap='round';
  g.strokeStyle='#33291f';g.lineWidth=5;g.beginPath();g.moveTo(0,128);g.lineTo(480,128);g.stroke();
  const twigs=[];for(let x=4;x<492;x+=8)for(const sd of[-1,1])twigs.push([x+rn()*6,sd,(Math.pow(1-x/512,0.75)*112+12)*(0.72+rn()*0.35),0.75+rn()*0.35]);
  twigs.sort(()=>rn()-0.5);
  for(const [x,sd,L,a] of twigs){const dx=Math.cos(a),dy=Math.sin(a)*sd,l0=(frost?19:13)+rn()*14;
    g.strokeStyle='#2c241b';g.lineWidth=1.6;g.beginPath();g.moveTo(x,128);g.lineTo(x+dx*L,128+dy*L);g.stroke();
    for(let d=2;d<L;d+=2.6)for(const q of[-1,1]){const px=x+dx*d,py=128+dy*d,b=Math.atan2(dy,dx)+q*(0.55+rn()*0.4),n=7+rn()*6;
      g.strokeStyle=`hsl(${128+rn()*34},${frost?13+rn()*9:24+rn()*14}%,${l0+rn()*9}%)`;g.lineWidth=1.5;g.beginPath();g.moveTo(px,py);g.lineTo(px+Math.cos(b)*n,py+Math.sin(b)*n);g.stroke()}
    if(frost&&rn()<0.8){const a0=rn()*0.5,a1=a0+0.2+rn()*0.4;for(let d=L*a0;d<L*Math.min(a1,1);d+=2.5){g.fillStyle=`rgba(${205+rn()*35|0},${214+rn()*30|0},${228+rn()*25|0},${0.55+rn()*0.4})`;g.beginPath();g.ellipse(x+dx*d+(rn()-0.5)*5,128+dy*d+(rn()-0.5)*5,2+rn()*3.4,1.4+rn()*2,rn()*3,0,7);g.fill()}}}
  g.fillStyle='#2f2720';g.fillRect(480,0,32,32);   // a solid patch for the trunk
  const im=g.getImageData(0,0,cw,ch).data; for(let i=0;i<im.length;i+=4)if(im[i+3]<8){im[i]=30;im[i+1]=38;im[i+2]=33}   // clear pixels take the needle colour, so edges don't go black
  const map=new THREE.DataTexture(new Uint8Array(im.buffer),cw,ch);map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=4;map.needsUpdate=true;
  // the tree
  const P=[],N=[],U=[],C=[],I=[],v=new THREE.Vector3(),V=(p,n,u,w,k)=>{P.push(p.x,p.y,p.z);v.copy(n).normalize();N.push(v.x,v.y,v.z);U.push(u,w);C.push(k,k,k);return P.length/3-1};
  const up=new THREE.Vector3(0,1,0); let SEG=2,WM=1;
  const card=(y,az,len,droop,roll,wid,t)=>{const out=new THREE.Vector3(Math.sin(az),0,Math.cos(az)),side=new THREE.Vector3(out.z,0,-out.x),dir=out.clone().multiplyScalar(Math.cos(droop)).addScaledVector(up,-Math.sin(droop)),nrm=new THREE.Vector3().crossVectors(dir,side).normalize(),w=side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(nrm,Math.sin(roll)),row=[];
    for(let q=0;q<=SEG;q++){const f=q/SEG,p=out.clone().multiplyScalar(0.02).setY(y).addScaledVector(dir,f*len).addScaledVector(up,-0.12*len*f*f);
      for(const e of[-1,1])row.push(V(p.clone().addScaledVector(w,e*wid*WM),out.clone().multiplyScalar(0.25+0.75*f).addScaledVector(up,0.55+0.3*t),f*0.985,0.5+e*0.5,(0.3+0.7*Math.pow(f,0.8))*(0.7+0.3*t)))}
    for(let q=0;q<SEG*2;q+=2)I.push(row[q],row[q+1],row[q+2],row[q+1],row[q+3],row[q+2])};
  const make=(P,N,U,C,I)=>{const G=new THREE.BufferGeometry();G.setAttribute('position',new THREE.Float32BufferAttribute(P,3));G.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));G.setAttribute('uv',new THREE.Float32BufferAttribute(U,2));G.setAttribute('color',new THREE.Float32BufferAttribute(C,3));G.setIndex(I);return G};
  const grow=(WH,less)=>{P.length=N.length=U.length=C.length=I.length=0;
  for(let k=0;k<WH;k++){const t=k/(WH-1),y=FIR_H*(0.07+0.885*Math.pow(t,0.92)),R=(2.55*Math.pow(1-t,0.82)+0.22)*(0.86+rn()*0.28),m=t>0.85?4:t>0.5?5:6-less;
    for(let q=0;q<m;q++){const az=k*2.4+q/m*6.283+rn()*0.5,L=R*(0.78+rn()*0.4),dr=0.55-0.95*t+rn()*0.18;card(y+rn()*0.25,az,L,dr,(rn()-0.5)*0.9,L*0.34*(t>0.7?1/WM:1)+0.12,t);if(q%2)card(y+0.1,az+0.3,L*0.9,dr+0.08,1.35+rn()*0.4,L*0.26+0.1,t)}}
  for(const a of[0,1.05,2.1])card(FIR_H*0.9,a,FIR_H*0.1,-1.5,0,0.2,1);
  for(let q=0;q<=5;q++){const a=q/5*6.283,o=new THREE.Vector3(Math.sin(a),0,Math.cos(a)),b=P.length/3;V(o.clone().multiplyScalar(0.24).setY(-0.6),o,0.97,0.06,0.8);V(o.clone().multiplyScalar(0.03).setY(FIR_H*0.93),o,0.97,0.06,0.5);if(q<5)I.push(b,b+2,b+1,b+1,b+2,b+3)}
  return make(P,N,U,C,I)};
  const geo=grow(27,0); SEG=1; WM=1.45; const mid=grow(20,1);   // mid: past 40 m, fewer and wider branches
  // its picture, for the distance
  const HW=3.2,rt=new THREE.WebGLRenderTarget(256,512,{type:THREE.HalfFloatType,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter,anisotropy:4}),sc=new THREE.Scene(),cam=new THREE.OrthographicCamera(-HW,HW,FIR_H*1.02,-0.3,0.1,50),bm=new THREE.MeshBasicMaterial({map,vertexColors:true,alphaTest:0.35,side:THREE.DoubleSide}),old=renderer.getClearColor(new THREE.Color()),oa=renderer.getClearAlpha();
  cam.position.z=20;sc.add(new THREE.Mesh(geo,bm));renderer.setRenderTarget(rt);renderer.setClearColor(0x1a221d,0);renderer.clear();renderer.render(sc,cam);renderer.setRenderTarget(null);renderer.setClearColor(old,oa);bm.dispose();
  P.length=N.length=U.length=C.length=I.length=0;
  for(const a of[0,1.047,2.094]){const cs=Math.cos(a),sn=Math.sin(a),b=P.length/3;for(const y of[0,1])for(const x of[-1,1]){const p=new THREE.Vector3(x*HW*cs,y?FIR_H*1.02:-0.3,x*HW*sn);V(p,new THREE.Vector3(x*cs*0.8,0.75,x*sn*0.8),(x+1)/2,y,1)}I.push(b,b+1,b+2,b+1,b+3,b+2)}
  const mat=(map,far)=>{const m=new THREE.MeshStandardMaterial({map,vertexColors:true,alphaTest:0.4,alphaToCoverage:true,side:THREE.DoubleSide,roughness:0.92});m.customProgramCacheKey=()=>'fir'+far;m.defines={...m.defines,FIR_PX:far?'vec2(256.,512.)':'vec2(512.,256.)',FIR_UP:far?'.1':'.26'};
    m.onBeforeCompile=q=>{Object.assign(q.uniforms,firU,{uDay:snowU.uDay});
      q.vertexShader='uniform vec2 uMid;uniform float uR,uTime;varying vec3 vWp;\n'+q.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvec2 at=instanceMatrix[3].xz;'+(far?'if(distance(at,uMid)<uR)transformed*=0.;':'float sw=position.y*position.y*.0009;transformed.x+=sin(uTime*1.1+at.x*.3)*sw;transformed.z+=cos(uTime*.9+at.y*.3)*sw;transformed.y+=sin(uTime*2.3+at.x+position.x*2.)*.03*length(position.xz);')+'vWp=(instanceMatrix*vec4(transformed,1.)).xyz;');
      q.fragmentShader='uniform vec3 uSunW;uniform float uDay;varying vec3 vWp;\n'+q.fragmentShader
      .replace('#include <map_fragment>',`diffuseColor*=texture2D(map,vMapUv,${far?'-1.4':'-.4'});
        {vec2 d=fwidth(vMapUv)*FIR_PX;diffuseColor.a*=1.+FIR_UP*max(0.,log2(max(d.x,d.y)));   // smaller copies of the picture lose thin needles: keep the tree from thinning out
        float z=1./gl_FragCoord.w;if(z<7.&&fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)>(z-2.5)/4.5)discard;}`)   // melt away right in front of the camera
      // partly covered pixels are blended by the picture's smoothing (MSAA), so thin tops and needles don't turn into blocks
      .replace('#include <alphatest_fragment>','diffuseColor.a=clamp((diffuseColor.a-.38)/max(fwidth(diffuseColor.a),.001)+.5,0.,1.);if(diffuseColor.a<.02)discard;')
      .replace('#include <opaque_fragment>','gl_FragColor=vec4(outgoingLight,diffuseColor.a);')
      .replace('#include <normal_fragment_maps>','normal=normalize(vNormal);')   // both sides of a card are lit alike
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        ${far?'reflectedLight.directDiffuse*=.4;   // a flat picture has no branches to shade each other, so take that shade off here':''}
        {vec3 L=normalize(vWp-cameraPosition);float b=pow(max(dot(L,normalize(vec3(uSunW.x,.15,uSunW.z))),0.),4.);reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.,.68,.42)*b*.9*uDay;}`)};return m};
  const k={geo,mat:mat(map,false),mid,...caster(rt.texture,HW),farGeo:make(P,N,U,C,I),farMat:mat(rt.texture,true)};
  return firs.kit[frost]=k;
}
// the shadow of a pine is drawn from its picture too: one flat card facing the sun (at night three crossed ones, for the headlights) instead of the whole tree
function caster(map,HW){
  const g=new THREE.PlaneGeometry(HW*2,FIR_H*1.02+0.3).translate(0,(FIR_H*1.02-0.3)/2,0).rotateY(Math.atan2(SUN_AT.x,SUN_AT.z)).translate(SUN_AT.x*0.5,0,SUN_AT.z*0.5);
  const hide=new THREE.MeshBasicMaterial({map,alphaTest:0.4,side:THREE.DoubleSide,colorWrite:false,depthWrite:false});   // the shadow pass takes its picture, cut-off and sides from here
  hide.onBeforeCompile=q=>{q.vertexShader=q.vertexShader.replace('#include <begin_vertex>','vec3 transformed=vec3(0.);')};hide.customProgramCacheKey=()=>'hide';
  return{card:g,hide,depth:new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map,alphaTest:0.4,side:THREE.DoubleSide})}}
function plantFirs(list,frost,night){
  const k=firKit(frost); if(!list.length)return k;
  field([[k.geo,40],[k.mid,FIR_R]],k.mat,list,false,{metres:FIR_R,noAO:true,noMir:true});
  field([[night?k.farGeo:k.card,Infinity]],k.hide,list.map(t=>({...t,ry:night?t.ry:0})),true,{metres:150,noAO:true,noMir:true,depth:k.depth,plain:true});
  return k;
}
const firO=new THREE.Object3D();
function buildStage(tr){
  sun.shadow.needsUpdate=true;   // new stage: redraw the cached shadow
  // textures too: a disposed shared one (signs, banners, ground detail) is simply re-uploaded when the next stage uses it
  if(stage){scene.remove(stage);stage.traverse(o=>{if(o.isInstancedMesh)o.dispose();if(o.userData.keep)return;o.geometry?.dispose();if(o.material&&o.material!==sharedMat){if(o.material.map?.isTexture)o.material.map.dispose();o.material.dispose?.()}})}
  stage=new THREE.Group(); scene.add(stage); obstacles=new Map(); fogTiles=[]; lodPairs=[]; fields.length=0; bankLods.length=0; mirY=null; clearSkids();
  const {biome,n,px,py,pz,tx,tz,surf,heightAt}=tr, r=rngFrom(tr.code+'/look');
  // night: a dim blue moon with no shadows to draw (which pays for the headlight), stars, and a shorter, darker view that also draws less
  const night=tr.night, horizon=night?new THREE.Color(biome.sky).multiplyScalar(0.14).lerp(new THREE.Color(0x101a30),0.6):new THREE.Color(biome.sky).lerp(GOLD,LOOK.gold);
  if(LOOK.hz&&!night)horizon.lerp(new THREE.Color(LOOK.hz[0]),LOOK.hz[1]);
  const wx=tr.weather||'clear', thick=wx==='fog'||wx==='storm';
  if(wx!=='clear')horizon.lerp(new THREE.Color(night?0x10151c:wx==='storm'?0xe2e8ec:wx==='fog'?0xbcc3c7:0x8f989f),night?0.4:0.72);   // weather greys the sky over   // warm haze at the horizon; fog uses the same colour so they meet cleanly
  scene.background=horizon.clone(); scene.fog=night?new THREE.Fog(horizon,25,380):new THREE.Fog(horizon,120*LOOK.fog,560*LOOK.fog*(ULTRA?0.7:LITE?0.85:1));
  if(wx!=='clear'){scene.fog.near=wx==='fog'?6:wx==='storm'?10:night?18:40;scene.fog.far=wx==='fog'?125:wx==='storm'?170:night?240:300}
  camera.far=thick?scene.fog.far+30:night?420:ULTRA?520:LITE?800:1200; camera.updateProjectionMatrix(); sky.scale.setScalar(night?0.4:ULTRA?0.5:LITE?0.75:1); sky.visible=!thick;   // sky and hills stay inside the view
  skyMat.uniforms.top.value.set(night?0x03081a:biome.top); if(LOOK.top&&!night)skyMat.uniforms.top.value.lerp(new THREE.Color(LOOK.top[0]),LOOK.top[1]); skyMat.uniforms.glow.value.set(night?0x7d93c9:LOOK.sun); skyMat.uniforms.bottom.value.copy(horizon); skyMat.uniforms.uNight.value=night?1:0; makeHills(biome,r,horizon,night); if(RICH&&biome.name==='Alpine'&&!night)makePeaks(horizon,hashStr(tr.code+'/peaks'));
  if(wx!=='clear'){skyMat.uniforms.top.value.lerp(horizon,0.8);skyMat.uniforms.glow.value.copy(horizon)} hills.visible=!thick;
  sun.color.set(night?0x8fa6e0:LOOK.sun); sun.intensity=(night?1.5:LOOK.si)*(wx==='clear'?1:night?0.6:0.42); sun.castShadow=!night; if(ULTRA){hemi.intensity=night?0.35:LOOK.hemi+0.7;amb.intensity=night?0.1:0.6}
  beam.visible=night; beam.castShadow=night&&isHi(); lampMat.color.set(0xfff4d6).multiplyScalar(night?2.2:1); dustMat.color.setScalar(night?0.3:1); if(RICH&&!night&&biome.name==='Alpine')dustMat.color.set(0xd3d8e6); birds.visible=!night; if(RICH){grade.uniforms.uCon.value=night?LOOK.con*0.3:LOOK.con;snowU.uDay.value=night?0:wx==='clear'?1:0.35;shaftU.uAmt.value=night?1:thick?0.7:wx==='rain'?0.4:biome.name==='Alpine'?0.35:0;raysOn=night||wx!=='clear'?0:1}
  grade.uniforms.uLift.value=night?0:LOOK.lift; grade.uniforms.uVig.value=night?0.5:LOOK.vig; bloom.threshold=night?0.75:0.95; bloom.strength=night?0.45:0.22;   // lamps glow (HIGH)
  hemi.groundColor.set(biome.low).multiplyScalar(night?0.15:1); updateEnvironment(); renderer.toneMappingExposure=night?1.25:(biome.name==='Alpine'?0.98:1.18)*LOOK.exp; expBase=renderer.toneMappingExposure; snowOn=wx==='rain'?null:wx==='storm'?{...STORM,n:ULTRA?900:LITE?1600:SNOWN}:AIR[biome.name]; rainOn=wx==='rain'?(ULTRA?800:LITE?1500:RAINN):0;   // snow is bright already: less exposure keeps its shading instead of clipping to white
  const ground=new THREE.Color(biome.ground), lowC=new THREE.Color(biome.low), hiC=new THREE.Color(biome.hi), rockC=new THREE.Color(biome.rock), tmpCol=new THREE.Color(), dryC=hiC.clone().lerp(new THREE.Color(0xb9a46a),0.55);

  // road: one smooth strip with shared vertices; colours across give verges, worn edges, two darker wheel ruts and a lighter crown
  // the outer edge is grass-coloured and slopes under the terrain, so gravel fades into grass through a loose verge instead of ending in a hard line
  // the outermost points form a grass bank sloping down to 3.2 m below the road: where the ground drops away (another part of the road runs close by,
  // lower down) you see a bank instead of the road edge hanging in the air; elsewhere it stays buried under the ground
  const across=[-W-4.4,-W-2.4,-W-0.9,-W+0.3,-2.3,-1.0,0,1.0,2.3,W-0.3,W+0.9,W+2.4,W+4.4], lift=[-3.2,-0.6,-0.15,0.05,0.07,0.06,0.1,0.06,0.07,0.05,-0.15,-0.6,-3.2], shadeA=[0,0,-1,0.86,1,0.8,1.06,0.8,1,0.86,-1,0,0];
  // scenery only: the road carries straight on for 180 m past both ends (e*), then fades into the grass and sinks under it,
  // so the stage never starts or stops at a cut edge
  const EX=tr.loop?0:90, M=n+1+EX*2, ex=new Float32Array(M), ey=new Float32Array(M), ez=new Float32Array(M), etx=new Float32Array(M), etz=new Float32Array(M);
  for(let j=0;j<M;j++){const c=clamp(j-EX,0,n), d=(j-EX-c)*STEP; ex[j]=px[c]+tx[c]*d; ez[j]=pz[c]+tz[c]*d; ey[j]=py[c]; etx[j]=tx[c]; etz[j]=tz[c]}
  // terrain grid, heights follow the nearest bit of road
  let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
  for(let j=0;j<M;j++){x0=Math.min(x0,ex[j]);x1=Math.max(x1,ex[j]);z0=Math.min(z0,ez[j]);z1=Math.max(z1,ez[j])}
  x0-=200;x1+=200;z0-=200;z1+=200;
  // terrain: a smooth indexed grid (shared vertices, smooth normals); heights follow the nearest bit of road
  const SG=16, sg=new Map(); for(let k=0;k<M;k++){const key=Math.floor(ex[k]/SG)+','+Math.floor(ez[k]/SG);if(!sg.has(key))sg.set(key,[]);sg.get(key).push(k)}
  const cell=6, nx=Math.ceil((x1-x0)/cell), nz=Math.ceil((z1-z0)/cell), NX=nx+1, hs=new Float32Array(NX*(nz+1)), ds=new Float32Array(NX*(nz+1));
  // speed (this was most of the stage build): the nearest road point comes from a 32 m bucket grid searched ring by ring,
  // and the far-field height blend (smooth, only used away from the road) is worked out every 4th grid point and interpolated
  const BG=32, bnx=Math.ceil((x1-x0)/BG)+1, bnz=Math.ceil((z1-z0)/BG)+1, bk3=Array.from({length:bnx*bnz},()=>[]);
  for(let k=0;k<M;k+=3)bk3[Math.floor((ez[k]-z0)/BG)*bnx+Math.floor((ex[k]-x0)/BG)].push(k);
  const CB=4, cnx=Math.ceil(nx/CB)+1, cnz=Math.ceil(nz/CB)+1, blend=new Float32Array(cnx*cnz);
  for(let cj=0;cj<cnz;cj++)for(let ci=0;ci<cnx;ci++){const x=x0+ci*CB*cell,z=z0+cj*CB*cell;let sw=0,sy=0;
    for(let k=0;k<M;k+=3){const dx=x-ex[k],dz=z-ez[k],d=dx*dx+dz*dz,w=1/(d*d+1);sw+=w;sy+=w*ey[k]}blend[cj*cnx+ci]=sy/sw}
  for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
    const x=x0+i*cell,z=z0+j*cell, qx=Math.floor((x-x0)/BG), qz=Math.floor((z-z0)/BG); let best=1e18,bk=0;
    for(let r=0;r<Math.max(bnx,bnz);r++){
      for(let b=qz-r;b<=qz+r;b++){if(b<0||b>=bnz)continue;const edge=b===qz-r||b===qz+r;
        for(let a=qx-r;a<=qx+r;a+=edge?1:2*r||1){if(a<0||a>=bnx)continue;for(const k of bk3[b*bnx+a]){const dx=x-ex[k],dz=z-ez[k],d=dx*dx+dz*dz;if(d<best||(d===best&&k<bk)){best=d;bk=k}}}}
      if(best<=(r*BG)*(r*BG))break}   // everything in the next ring is at least r*BG away
    // away from the road, follow a distance-weighted blend of road heights rather than the single nearest point:
    // halfway between two parts of the road at different heights the nearest point flips, which left a jagged cliff
    const dd=Math.sqrt(best), f=clamp((dd-W-8)/30,0,1);
    let bl=ey[bk]; if(f>0){const u=i/CB,v=j/CB,ci=Math.min(Math.floor(u),cnx-2),cj=Math.min(Math.floor(v),cnz-2),fu=u-ci,fv=v-cj,o=cj*cnx+ci;
      bl=(blend[o]*(1-fu)+blend[o+1]*fu)*(1-fv)+(blend[o+cnx]*(1-fu)+blend[o+cnx+1]*fu)*fv}
    ds[j*NX+i]=dd; let h=heightAt(x,z,ey[bk]+(bl-ey[bk])*f,dd)-(dd<W+3?0.6:0);   // tuck the ground under the road and its verge, so the edge meets the ground on the steep part of the bank (a shallow meeting zig-zagged along the 6 m grid on bends)
    // where roads cross or pass close (editor tracks), the ground must also stay below every other road part near this point,
    // with a bank sloping up from its edge; otherwise the higher road's ground buries the lower road
    const gx=Math.floor(x/SG),gz=Math.floor(z/SG);
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const k of sg.get((gx+a)+','+(gz+b))||[]){const d=Math.hypot(x-ex[k],z-ez[k]);if(d<W+16)h=Math.min(h,ey[k]-0.6+Math.max(0,d-W-1)*0.8)}
    hs[j*NX+i]=h;
  }
  // ponds (Forest) and frozen lakes (Alpine) on flat ground away from the road: the ground is carved into a bowl under a water level
  // set just below the lowest point of its shore, so the water can never spill; the shoreline is wherever the ground meets the water
  const ponds=[], gi=(x,z)=>clamp(Math.round((z-z0)/cell),0,nz)*NX+clamp(Math.round((x-x0)/cell),0,nx);
  if(!biome.blob){const wr=rngFrom(tr.code+'/water');
    for(let t=0;t<300&&ponds.length<(biome.name==='Alpine'?3:4);t++){
      const R=14+wr()*14, x=x0+R*1.5+wr()*(x1-x0-R*3), z=z0+R*1.5+wr()*(z1-z0-R*3), d=ds[gi(x,z)];
      if(d<R*1.45+W+25||d>230||ponds.some(p=>Math.hypot(p.x-x,p.z-z)<p.r+R+30))continue;
      let lo=1e9,hi=-1e9;for(let a=0;a<16;a++)for(const f of[0,0.5,1,1.45]){const y=hs[gi(x+Math.cos(a*0.39)*R*f,z+Math.sin(a*0.39)*R*f)];lo=Math.min(lo,y);hi=Math.max(hi,y)}
      if(hi-lo<(biome.name==='Alpine'?8:4))ponds.push({x,z,r:R,y:lo-0.25})}
    // ULTRA: up to three more lakes right beside straighter parts of the road, clear of crowds, boards and jumps
    if(RICH&&biome.name==='Alpine'){const lr=rngFrom(tr.code+'/lakes'),near=[];
      for(let t=0;t<5000&&near.length<3;t++){const i=tr.start+30+Math.floor(lr()*(tr.finish-tr.start-60)),sd=lr()<0.5?-1:1,R=(t<2500?24:16)+lr()*12,o=R+W+7,x=px[i]+tz[i]*o*sd,z=pz[i]-tx[i]*o*sd;
        if(ds[gi(x,z)]<R+W+3||ponds.some(p=>Math.hypot(p.x-x,p.z-z)<p.r+R+(p.i!=null?90:30))||tr.features.some(f=>Math.abs(f.i-i)<42))continue;
        let bend=0,rl=1e9,rh=-1e9;for(let k=i-14;k<=i+14;k++){bend=Math.max(bend,Math.abs(tr.bendAt(k)));rl=Math.min(rl,py[k]);rh=Math.max(rh,py[k])} if(bend>0.25)continue;
        let lo=1e9,hi=-1e9;for(let a=0;a<16;a++)for(const f of[0,0.5,1,1.45]){const vx=x+Math.cos(a*0.39)*R*f,vz=z+Math.sin(a*0.39)*R*f,v=gi(vx,vz);if(ds[v]<W+5)continue;lo=Math.min(lo,hs[v]);hi=Math.max(hi,hs[v])}
        const y=Math.min(lo-0.25,rl-1.1);if(hi-y<12&&rh-y<3.6){const p={x,z,r:R,y,i};ponds.push(p);near.push(p)}}
      tr.lakes=near}
    for(const p of ponds){const ext=p.r*(p.i!=null?2.3:1.4);for(let j=Math.max(0,Math.floor((p.z-ext-z0)/cell));j<=Math.min(nz,Math.ceil((p.z+ext-z0)/cell));j++)for(let i=Math.max(0,Math.floor((p.x-ext-x0)/cell));i<=Math.min(nx,Math.ceil((p.x+ext-x0)/cell));i++){
      const v=j*NX+i, d=Math.hypot(x0+i*cell-p.x,z0+j*cell-p.z); if(p.i!=null&&ds[v]<W+2)continue;
      if(p.i!=null&&d>ext)continue;
      const bowl=d<p.r?p.y-0.1-1.6*(1-(d/p.r)**2):p.y-0.1+(d-p.r)*0.35; hs[v]=Math.min(hs[v],p.i!=null?Math.max(bowl,hs[v]-Math.max(0,ds[v]-W-3.5)*1.1):bowl)}}}   // beside the road the ground is lowered gradually, whichever part of the road it belongs to
  const tp=new Float32Array(NX*(nz+1)*3), tc=new Float32Array(NX*(nz+1)*3), tu=new Float32Array(NX*(nz+1)*2), ti=[];
  const H=(i,j)=>hs[clamp(j,0,nz)*NX+clamp(i,0,nx)];
  for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
    const v=j*NX+i, x=x0+i*cell, z=z0+j*cell, h=hs[v];
    tp[v*3]=x; tp[v*3+1]=h; tp[v*3+2]=z; tu[v*2]=x/9; tu[v*2+1]=z/9;
    // colour by height (valleys darker, rises lighter), slope (steep = rock), soft patches, and a worn band beside the road
    const patch=0.5+0.5*Math.sin(x*0.017+Math.sin(z*0.011)*2)*Math.cos(z*0.014), slope=Math.hypot(H(i+1,j)-H(i-1,j),H(i,j+1)-H(i,j-1))/(2*cell);
    tmpCol.copy(lowC).lerp(hiC,clamp((h+4)/22+patch*0.4-0.15,0,1)).lerp(rockC,clamp((slope-(biome.name==='Alpine'?0.27:0.35))*2.5,0,1));   // Alpine: rock shows through on the steeper mountain faces
    tmpCol.lerp(lowC,clamp(1-(ds[v]-W-2)/10,0,0.35));
    // straw-coloured dry patches and mottling at two smaller scales break up the flat green
    if(biome.tuft)tmpCol.lerp(dryC,clamp(Math.sin(x*0.009-z*0.013+1.7)*Math.cos(x*0.012+z*0.006)*1.6-0.35,0,0.45));
    if(biome.tuft)for(const p of ponds)if(Math.hypot(x-p.x,z-p.z)<p.r*1.45)tmpCol.lerp(MUD,clamp(1-(h-p.y)/2.6,0,0.7));   // wet, dark shore
    if(biome.blob){const band=0.5+0.5*Math.sin(h*1.1+Math.sin(x*0.01+z*0.008)*1.5);tmpCol.lerp(SAND,clamp(0.15-h*0.015,0,0.15)*(0.5+0.5*Math.sin(x*0.02-z*0.015))).lerp(band>0.5?SAND:REDROCK,Math.abs(band-0.5)*(band>0.5?0.4:0.9))}
    tmpCol.multiplyScalar(1+0.12*(Math.sin(x*0.083+z*0.051)*Math.sin(z*0.077-x*0.034)+0.5*Math.sin(x*0.21+z*0.17)));
    tc[v*3]=tmpCol.r; tc[v*3+1]=tmpCol.g; tc[v*3+2]=tmpCol.b;
    if(i<nx&&j<nz)ti.push(v,v+NX,v+1,v+1,v+NX,v+NX+1);
  }
  const tg=new THREE.BufferGeometry(); tg.setAttribute('position',new THREE.BufferAttribute(tp,3)); tg.setAttribute('color',new THREE.BufferAttribute(tc,3));
  tg.setAttribute('uv',new THREE.BufferAttribute(tu,2)); tg.setIndex(ti); tg.computeVertexNormals();
  const terrain=new THREE.Mesh(tg,new THREE.MeshStandardMaterial({vertexColors:true,map:grassTex,roughness:0.95})); if(RICH&&biome.name==='Alpine')snowy(terrain.material); terrain.receiveShadow=true; stage.add(terrain);
  // height of the drawn ground at (x,z), from the same two triangles per cell the mesh uses. Scenery must use this, not the road
  // sample it was placed from: where the road passes close to another part of itself (the end of a loop, hairpins) the ground
  // follows the nearer road, and the two heights differ, which left trees and rocks floating or sunk
  const terrainY=(x,z)=>{const gx=clamp((x-x0)/cell,0,nx-1e-6), gz=clamp((z-z0)/cell,0,nz-1e-6), i=Math.floor(gx), j=Math.floor(gz), fx=gx-i, fz=gz-j;
    const h00=hs[j*NX+i], h10=hs[j*NX+i+1], h01=hs[(j+1)*NX+i], h11=hs[(j+1)*NX+i+1];
    return fx+fz<=1?h00+fx*(h10-h00)+fz*(h01-h00):h11+(1-fx)*(h01-h11)+(1-fz)*(h10-h11)};
  // lowest ground under a footprint of radius R: on a slope an object set at its centre height leaves its downhill side in the air
  const groundY=(x,z,R)=>{let y=terrainY(x,z);for(let a=0;a<8;a++)y=Math.min(y,terrainY(x+R*Math.cos(a*0.785),z+R*Math.sin(a*0.785)));return y};
  const gIdx=(x,z)=>clamp(Math.round((z-z0)/cell),0,nz)*NX+clamp(Math.round((x-x0)/cell),0,nx);   // nearest terrain point
  tr.groundY=RICH&&tr.lakes?.length?(x,z)=>{let y=terrainY(x,z);for(const p of tr.lakes)if(Math.hypot(x-p.x,z-p.z)<p.r*1.4)y=Math.max(y,p.y);return y}:terrainY;   // the roadside lakes carry the car on their ice
   // the car uses the drawn ground off the road, so it can't sink into a hill or float over a dip
  const A=across.length, rp=[],rc=[],ru=[],ri=[], vergeC=new THREE.Color(), grassEdge=lowC.clone().lerp(hiC,0.2);
  // on a bend tighter than the strip is wide, the inside points would cross over each other and the surface folds and flickers;
  // limit how far out they go on the inside to just short of the bend's centre, so the inside of a hairpin fills in as one surface
  // how high each bit of road is above the ground under it: above 2.2 m it is a bridge, drawn with a thin concrete edge instead of a grass bank,
  // and its verges stop at the rails
  const clr=new Float32Array(M); for(let j=0;j<M;j++)clr[j]=ey[j]-terrainY(ex[j],ez[j]);
  const bridge=new Uint8Array(M); for(let j=0;j<M;j++){let c=1e9;for(let o=-4;o<=4;o++)c=Math.min(c,clr[clamp(j+o,0,M-1)]);bridge[j]=c>2.2?1:0}
  const rawR=new Float32Array(M), side=new Int8Array(M), lim=[new Float32Array(M),new Float32Array(M)];   // lim[0]: right side, lim[1]: left side
  for(let j=0;j<M;j++){const a=clamp(j-3,0,M-1),b=clamp(j+3,0,M-1),cr=etx[a]*etz[b]-etz[a]*etx[b],ang=Math.acos(clamp(etx[a]*etx[b]+etz[a]*etz[b],-1,1));
    rawR[j]=(b-a)*STEP/Math.max(ang,1e-6); side[j]=cr<0?1:-1}
  // each side only takes the radius of bends that turn towards it: one shared limit also pulled in the outside edge just before a hairpin, leaving a notch
  for(let j=0;j<M;j++)for(let q=0;q<2;q++){let r=1e9;for(let o=-6;o<=6;o++){const k=clamp(j+o,0,M-1);if((side[k]>0?1:0)===q)r=Math.min(r,rawR[k])}lim[q][j]=0.7*r}
  // then check every quad: any that still flipped over gets its inside points pulled in further, until none do
  const OX=(j,a)=>{const L=lim[across[a]>0?1:0][j];let o=Math.abs(across[a])>L?Math.sign(across[a])*L:across[a];if(bridge[j])o=clamp(o,-W-1.2,W+1.2);return [ex[j]+etz[j]*o,ez[j]-etx[j]*o]};
  for(let it=0;it<40;it++){let bad=false;
    for(let j=0;j<M-1;j++)for(let a=0;a<A-1;a++){const [x0,z0]=OX(j,a),[x1,z1]=OX(j+1,a),[x2,z2]=OX(j,a+1),[x3,z3]=OX(j+1,a+1);
      if((z1-z0)*(x2-x0)-(x1-x0)*(z2-z0)<-1e-4||(z1-z2)*(x3-x2)-(x1-x2)*(z3-z2)<-1e-4){const q=across[a]+across[a+1]>0?1:0;lim[q][j]*=0.8;lim[q][j+1]*=0.8;bad=true;break}}
    if(!bad)break}
  // the loop above pulls in single samples, which left a saw-tooth edge; spread each pull-in over its neighbours (pulling in further never re-folds)
  for(const L of lim){const l2=L.slice();for(let j=0;j<M;j++){let m=1e9;for(let o=-6;o<=6;o++)m=Math.min(m,l2[clamp(j+o,0,M-1)]+Math.abs(o)*0.35);L[j]=m}}
  const concrete=new THREE.Color(0x8d8a84);
  for(let j=0;j<M;j++){
    const base=new THREE.Color(SURF[surf[clamp(j-EX,0,n)]].col); if(biome.blob&&surf[clamp(j-EX,0,n)]!=='tarmac')base.lerp(SAND,0.3).offsetHSL(0,-0.08,0.02); const f=1+0.03*Math.sin(j*0.045)+0.02*Math.sin(j*0.17);
    const beyond=Math.max(EX-j,j-EX-n,0)*STEP, fade=clamp((beyond-110)/60,0,1);
    for(let a=0;a<A;a++){
      const [vx,vz]=OX(j,a);
      // on the inside of a tight bend the outer rows are pulled in to the same point; giving them the bank's 3 m drop there stood a dark wall up through the road
      const pinched=Math.abs(across[a])>lim[across[a]>0?1:0][j], edge=a===0||a===A-1, lf=bridge[j]&&edge?-0.7:pinched?Math.max(lift[a],-0.6):lift[a];
      rp.push(vx,ey[j]+lf-fade*0.9,vz); ru.push(across[a]/4,j*STEP/5);
      let c=bridge[j]&&shadeA[a]<=0?vergeC.copy(concrete):(shadeA[a]>0?base.clone().multiplyScalar(shadeA[a]*f):shadeA[a]<0?vergeC.copy(base).multiplyScalar(0.8).lerp(grassEdge,0.5):vergeC.copy(grassEdge)).lerp(grassEdge,fade);
      // cars cut across the outside of tight bends and throw road material onto the verge there
      if(shadeA[a]<=0&&!bridge[j]&&(side[j]>0?1:0)!==(across[a]>0?1:0))c.lerp(tmpCol.copy(base).multiplyScalar(0.92),clamp(26/rawR[j]-0.35,0,0.55)*(1-fade));
      rc.push(c.r,c.g,c.b);
      if(j<M-1&&a<A-1){const q=j*A+a;ri.push(q,q+A,q+1,q+1,q+A,q+A+1)}
    }
  }
  const roadGeo=new THREE.BufferGeometry(); roadGeo.setAttribute('position',new THREE.Float32BufferAttribute(rp,3)); roadGeo.setAttribute('color',new THREE.Float32BufferAttribute(rc,3));
  roadGeo.setAttribute('uv',new THREE.Float32BufferAttribute(ru,2)); roadGeo.setIndex(ri); roadGeo.computeVertexNormals();
  const road=new THREE.Mesh(roadGeo,new THREE.MeshStandardMaterial({vertexColors:true,map:gravelTex,roughness:tr.weather==='rain'?0.5:0.88,color:tr.weather==='rain'?0xb0b0b0:0xffffff})); road.receiveShadow=true; stage.add(road);
  const richSnow=RICH&&(biome.name==='Alpine'||surf.includes('snow'));
  // painted lines on tarmac: solid edge lines and a dashed centre line, laid just above the road surface (height from the same cross-section)
  const liftAt=o=>{o=Math.abs(o);for(let a=6;a<A-1;a++)if(o<=across[a+1])return lift[a]+(lift[a+1]-lift[a])*(o-across[a])/(across[a+1]-across[a]);return lift[A-1]};
  tr.liftAt=liftAt; const lineO=tr.lineO=lineOffsets(tr,i=>lim[0][i+EX],i=>lim[1][i+EX]);
  if(richSnow){const rt=new Float32Array(M*A*4), sn=new Float32Array(M*A);
    for(let j=0;j<M;j++)for(let a=0;a<A;a++){const q=j*A+a,i=clamp(j-EX,0,n),L=lim[across[a]>0?1:0][j],o=Math.sign(across[a])*Math.min(Math.abs(across[a]),L),s=surf[i];
      for(const [k,o0] of[[0,-0.95],[1,0.95]])rt[q*4+k]=s==='snow'?o-(o0+0.25*Math.sin(j*0.013+o0)+lineO[i]):9;
      rt[q*4+2]=etz[j];rt[q*4+3]=-etx[j]; sn[q]=shadeA[a]>0?+(s==='snow'):+(biome.name==='Alpine'&&!bridge[j])}
    roadGeo.setAttribute('aRut',new THREE.BufferAttribute(rt,4)); roadGeo.setAttribute('aSnow',new THREE.BufferAttribute(sn,1)); snowy(road.material,true)}
  const lp=[],li=[];
  for(const [o0,dash] of [[-(W-0.6),false],[W-0.6,false],[0,true]]){let prev=-1;
    for(let j=EX;j<=EX+n;j++){
      if(surf[j-EX]!=='tarmac'||(dash&&Math.floor(j*STEP/3)%2)){prev=-1;continue}
      const L=lim[o0>0?1:0][j], o=o0?Math.sign(o0)*Math.min(Math.abs(o0),L-0.3):0, v=lp.length/3;
      for(const s of[-0.08,0.08])lp.push(ex[j]+etz[j]*(o+s),ey[j]+liftAt(o+s)+0.015,ez[j]-etx[j]*(o+s));
      if(prev>=0)li.push(prev,v,prev+1,prev+1,v,v+1); prev=v}}
  if(li.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(lp,3));g.setIndex(li);g.computeVertexNormals();
    const lines=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0xd9d5c8,roughness:0.75,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));lines.receiveShadow=true;stage.add(lines)}
  // worn wheel tracks on gravel and snow: two darker bands that fade out at their edges and come and go along the road.
  // They follow the racing line, as real ones do: every car before you took it
  const rkP=[],rkC=[],rkI=[], tcol={gravel:new THREE.Color(0x2e2418),...(RICH?{}:{snow:new THREE.Color(0x6f7d94)})};   // ULTRA carves the snow ones into the surface itself
  for(const o0 of[-0.95,0.95]){let prev=-1;
    for(let j=EX;j<=EX+n;j++){const s=surf[j-EX];if(!tcol[s]){prev=-1;continue}
      const k=0.3*(0.7+0.3*Math.sin(j*0.05+o0*3)), drift=0.25*Math.sin(j*0.013+o0), v=rkP.length/3;
      for(const [d,al] of[[-0.32,0],[0,k],[0.32,0]]){let o=o0+drift+d+lineO[j-EX];o=Math.sign(o)*Math.min(Math.abs(o),lim[o>0?1:0][j]-0.3);rkP.push(ex[j]+etz[j]*o,ey[j]+liftAt(o)+0.012,ez[j]-etx[j]*o);rkC.push(tcol[s].r,tcol[s].g,tcol[s].b,al)}
      if(prev>=0)for(const q of[0,1])rkI.push(prev+q,v+q,prev+q+1,prev+q+1,v+q,v+q+1); prev=v}}
  if(rkI.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(rkP,3));g.setAttribute('color',new THREE.Float32BufferAttribute(rkC,4));g.setIndex(rkI);g.computeVertexNormals();
    const ruts=new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true,transparent:true,depthWrite:false,roughness:0.95,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));ruts.receiveShadow=true;stage.add(ruts)}


  // trees and rocks beside the road (solid: they go into the obstacle grid)
  const zones=[{x:px[tr.start],z:pz[tr.start],r:24},...ponds.map(p=>({x:p.x,z:p.z,r:p.r*1.2}))];   // crowd areas, the start (menu showroom) and the water, kept clear of trees
  for(let j=0;j<M;j+=3)if(j<EX||j>EX+n)zones.push({x:ex[j],z:ez[j],r:W+4});   // and the road extensions
  // is a point on or beside any part of the road? (a loop passes the same area more than once, so check the whole road through a grid)
  const roadGrid=new Map(), RG=20; for(let k=0;k<=n;k+=2){const key=Math.floor(px[k]/RG)+','+Math.floor(pz[k]/RG);if(!roadGrid.has(key))roadGrid.set(key,[]);roadGrid.get(key).push(k)}
  const near=(x,z)=>{const cx=Math.floor(x/RG),cz=Math.floor(z/RG);for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const k of roadGrid.get((cx+a)+','+(cz+b))||[])if(Math.hypot(x-px[k],z-pz[k])<W+3.5)return true;
    return zones.some(q=>Math.hypot(x-q.x,z-q.z)<q.r)};
  const place=(count,minOff,maxOff,make)=>{
    const out=[]; let guard=0;
    while(out.length<count&&guard++<count*4){
      const i=Math.floor(r()*n), side=r()<0.5?-1:1, off=minOff+Math.pow(r(),1.6)*(maxOff-minOff);
      const x=px[i]+tz[i]*off*side, z=pz[i]-tx[i]*off*side;
      if(near(x,z,i))continue;
      out.push(make(x,groundY(x,z,0.8),z));
    }
    return out;
  };
  const dummy=new THREE.Object3D();
  // instances can carry their own colour (t.c), which gives each tree and tuft a slightly different shade
  const one=(geo,material,list,cast)=>{const m=new THREE.InstancedMesh(geo,material,list.length);m.castShadow=cast;m.receiveShadow=true;list.forEach((t,i)=>{dummy.position.set(t.x,t.y,t.z);dummy.rotation.set(t.rx||0,t.ry,0);dummy.scale.set(t.sx??t.s,t.sy??t.s,t.sz??t.s);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);if(t.c)m.setColorAt(i,t.c)});m.computeBoundingSphere();fogTiles.push(m);stage.add(m);return m};
  // big lists are split into 200 m tiles, each a mesh with its own bounds, so the renderer skips tiles that are off screen or outside the
  // shadow box (one mesh for the whole stage is never skipped). Tiny lists, and the crowd (animated by index, whole=true), stay one mesh
  const instanced=(geo,material,list,cast=true,whole=false,lo=null)=>{if(!list.length||!geo)return null;if(RICH){field(lo?[[geo,24],[lo,Infinity]]:[[geo,Infinity]],material,list,cast,{range:cast?420:260});return null}if(whole||list.length<=30)return one(geo,material,list,cast);
    const tiles=new Map();for(const t of list){const k=Math.floor(t.x/200)+','+Math.floor(t.z/200);if(!tiles.has(k))tiles.set(k,[]);tiles.get(k).push(t)}
    for(const l of tiles.values())one(geo,material,l,cast);return null};
  const shade=(hex,amt)=>new THREE.Color(hex).offsetHSL((r()-0.5)*0.04,(r()-0.5)*0.1,(r()-0.5)*amt);
  const solid=(x,z,rad,y)=>{const k=Math.floor(x/10)+','+Math.floor(z/10);if(!obstacles.has(k))obstacles.set(k,[]);obstacles.get(k).push({x,z,r:rad,y})};
  // crowds and fences on the outside of sharp bends and beside every jump or drop
  const spots=[{i:tr.start+16,s:1},...tr.features.map(f=>({i:f.i,s:r()<0.5?-1:1}))];   // spectators just after the start, then at every jump and drop
  for(let i=tr.start+40;i<tr.finish-20;i++){const b=tr.bendAt(i);if(Math.abs(b)>0.28&&Math.abs(b)>=Math.abs(tr.bendAt(i-1))&&Math.abs(b)>=Math.abs(tr.bendAt(i+1))&&spots.every(q=>Math.abs(q.i-i)>60))spots.push({i,s:Math.sign(b)})}
  const fencePosts=[],rails=[],bodies=[],heads=[];
  for(const {i:c,s} of spots.slice(0,14)){
    const at=(k,off)=>[px[k]+tz[k]*off*s,pz[k]-tx[k]*off*s];
    let last=null;
    for(let k=Math.max(1,c-9);k<=Math.min(n-1,c+9);k+=2){
      const [x,z]=at(k,W+5), y=terrainY(x,z); fencePosts.push({x,y,z,s:1,ry:0}); solid(x,z,0.45);
      if(last){const dx=x-last[0],dz=z-last[2];for(const h of[0.55,1.0])rails.push({x:(x+last[0])/2,y:(y+last[1])/2+h,z:(z+last[2])/2,s:1,sz:Math.hypot(dx,dz),ry:Math.atan2(dx,dz)})}
      last=[x,y,z];
    }
    const [cx,cz]=at(c,W+9); zones.push({x:cx,z:cz,r:16});
    for(let q=0;q<10+Math.floor(r()*8);q++){
      const k=clamp(c+Math.round((r()-0.5)*18),1,n-1), off=W+6.4+r()*5, [x,z]=at(k,off), y=groundY(x,z,0.6);
      const ry=Math.atan2(px[k]-x,pz[k]-z), sc=0.9+r()*0.25;
      bodies.push({x,y,z,s:sc,ry,ph:r()*6.3,c:new THREE.Color(JACKETS[Math.floor(r()*JACKETS.length)]).offsetHSL(0,(r()-0.5)*0.1,(r()-0.5)*0.08)});
      heads.push({x,y,z,s:sc,ry,ph:bodies[bodies.length-1].ph,c:new THREE.Color().setHSL(0.07,0.35+r()*0.2,0.3+r()*0.35)});
    }
  }
  instanced(sceneryGeo('FencePost')??new THREE.BoxGeometry(0.14,1.3,0.14).translate(0,0.65,0),vmat(0xd9d2c3,!!sceneryGeo('FencePost')),fencePosts);
  instanced(new THREE.BoxGeometry(0.06,0.12,1),mat(0xe23b3b),rails);
  // bridges: a concrete deck under the road, posts and a steel rail along both edges (solid, at deck height), and pillars down to the
  // ground, left out wherever one would stand in the road underneath
  const bPosts=[],bRails=[],pillars=[], lastRail=[null,null];
  const overRoad=(x,z,j)=>{const gx=Math.floor(x/SG),gz=Math.floor(z/SG);for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const k of sg.get((gx+a)+','+(gz+b))||[])if(Math.abs(k-j)>40&&Math.hypot(x-ex[k],z-ez[k])<W+2.5)return true;return false};
  for(let j=0;j<M;j++){
    if(!bridge[j]){lastRail[0]=lastRail[1]=null;continue}
    const ry=Math.atan2(etx[j],etz[j]);
    [-1,1].forEach((sd,q)=>{const x=ex[j]+etz[j]*(W+0.6)*sd, z=ez[j]-etx[j]*(W+0.6)*sd, y=ey[j]; solid(x,z,0.4,y);
      if(j%2===0){bPosts.push({x,y,z,s:1,ry});const l=lastRail[q];if(l){const dx=x-l[0],dz=z-l[2];bRails.push({x:(x+l[0])/2,y:(y+l[1])/2+0.75,z:(z+l[2])/2,s:1,sz:Math.hypot(dx,dz),ry:Math.atan2(dx,dz)})}lastRail[q]=[x,y,z]}
      if(j%12===0&&!overRoad(x,z,j)){const g=terrainY(x,z);if(y-g>1)pillars.push({x,y:g,z,s:1,sy:y-0.6-g,ry})}});
  }
  const dp=[],di=[];
  for(let j=0;j<M;j++){if(!bridge[j])continue;const v=dp.length/3;
    for(const [o,dy] of [[-W-1.2,-0.1],[-W-1.2,-1.1],[W+1.2,-1.1],[W+1.2,-0.1]])dp.push(ex[j]+etz[j]*o,ey[j]+dy,ez[j]-etx[j]*o);
    if(j>0&&bridge[j-1])for(const [a,b] of [[0,1],[1,2],[2,3]])di.push(v-4+a,v+a,v-4+b,v-4+b,v+a,v+b)}
  if(di.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(dp,3));g.setIndex(di);g.computeVertexNormals();
    const deck=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0x8d8a84,roughness:0.9,side:THREE.DoubleSide}));deck.castShadow=deck.receiveShadow=true;stage.add(deck)}
  instanced(new THREE.BoxGeometry(0.16,0.9,0.16).translate(0,0.45,0),mat(0xb9b6ae),bPosts);
  instanced(new THREE.BoxGeometry(0.08,0.14,1),mat(0x9aa3ab),bRails);
  instanced(new THREE.BoxGeometry(1.1,1,1.1).translate(0,0.5,0),mat(0x8d8a84),pillars);
  // people: dark trousers and a jacket (vertex colours keep the legs dark while the instance colour paints the jacket), and a head
  const person=sceneryGeo('Person')??mergeGeometries([tintGeo(new RoundedBoxGeometry(0.4,0.8,0.26,2,0.07).translate(0,0.4,0),0.16),tintGeo(new RoundedBoxGeometry(0.56,0.62,0.34,2,0.12).translate(0,1.08,0),1)]);
  if(RICH){const pm=new THREE.MeshStandardMaterial({name:'crowd',vertexColors:true,roughness:0.85}),head=sceneryGeo('Head')??new THREE.SphereGeometry(0.15,14,10).translate(0,1.55,0);
    field([[person,26],[rough(person,11),Infinity]],pm,bodies,true,{hop:true,range:300});field([[head,20],[rough(head,4),Infinity]],mat(0xffffff),heads,true,{hop:true,metres:260});crowd=null}
  else crowd={bodies,heads,bm:instanced(person,new THREE.MeshStandardMaterial({name:'crowd',vertexColors:true,roughness:0.85}),bodies,true,true),hm:instanced(sceneryGeo('Head')??new THREE.SphereGeometry(0.15,14,10).translate(0,1.55,0),mat(0xffffff),heads,true,true)};
  // they hop when the car is near, so never let the renderer skip them on stale bounds
  if(crowd)for(const m of[crowd.bm,crowd.hm])if(m)m.frustumCulled=false;

  // where woods grow: a noise map gives patches of forest with clearings between them; Alpine trees thin out up the slopes and leave
  // the steep rock bare; the Canyon stays sparse
  const wn=perlin(hashStr(tr.code+'/woods')), baseY=py.reduce((a,b)=>a+b,0)/py.length;
  const slopeAt=(x,z)=>Math.hypot(terrainY(x+3,z)-terrainY(x-3,z),terrainY(x,z+3)-terrainY(x,z-3))/6;
  const woods=(x,z)=>{let p=clamp(wn(x/240,z/240)*2.6+(biome.name==='Forest'?0.42:0.25)+0.35*wn(x/70+9,z/70),0,1);
    if(biome.name==='Alpine')p*=clamp(1-(terrainY(x,z)-baseY-14)/18,0,1)*clamp(1-(slopeAt(x,z)-0.45)*3,0,1);
    return biome.blob?0.12+0.25*p:p};
  // trees start further back and stay smaller near the road, so they don't block the high camera; two kinds per biome
  // height varies on its own (sy) so the forest edge is a ragged skyline, not a row of copies
  const trees=place(ULTRA?300:LITE?500:800,W+9,95,(x,y,z)=>{const s=0.6+r()*0.7;return{x,y,z,s,sy:s*(0.8+r()*0.5),ry:r()*6.3,kind:r()<0.3?1:0,c:null}}).filter(t=>r()<0.35+woods(t.x,t.z));
  // and woods over the rest of the land, out to the edge: the lightest models, no shadows (they're far from the car)
  {const S=(biome.blob?15:7)*(LITE?2.2:1);for(let z=z0+30;z<z1-30;z+=S)for(let x=x0+30;x<x1-30;x+=S){const jx=x+(r()-0.5)*S,jz=z+(r()-0.5)*S;
    if(ds[gIdx(jx,jz)]<95||r()>woods(jx,jz)||ponds.some(p=>Math.hypot(jx-p.x,jz-p.z)<p.r*1.25))continue;const s=0.85+r()*0.6;trees.push({x:jx,y:groundY(jx,jz,0.8),z:jz,s,sy:s*(0.8+r()*0.5),ry:r()*6.3,kind:r()<0.3?1:0,c:null,far:true})}}
  // woods: clumps of trees set back from the road, so the stage runs through forest rather than past single trees
  for(let i=tr.start+10;i<n;i+=12+Math.floor(r()*20)){
    const side=r()<0.5?-1:1, off=W+16+r()*40, cx=px[i]+tz[i]*off*side, cz=pz[i]-tx[i]*off*side, R=6+r()*12;
    for(let q=0,m=10+Math.floor(r()*18);q<m;q++){
      const a=r()*6.3, d=Math.sqrt(r())*R, x=cx+Math.cos(a)*d, z=cz+Math.sin(a)*d, s=0.6+r()*0.75;
      if(!near(x,z,i))trees.push({x,y:groundY(x,z,0.8),z,s,sy:s*(0.8+r()*0.5),ry:r()*6.3,kind:r()<0.3?1:0,c:null});
    }
  }
  if(RICH&&biome.name==='Alpine'){
    // ULTRA: denser pines along the road, from their own random numbers so everything else on the stage stays where it is
    const fr=rngFrom(tr.code+'/film');
    for(let q=0;q<2600;q++){const i=Math.floor(fr()*n),sd=fr()<0.5?-1:1,o=W+9.5+fr()*fr()*60,x=px[i]+tz[i]*o*sd+(fr()-0.5)*3,z=pz[i]-tx[i]*o*sd+(fr()-0.5)*3,v=fr(),v2=fr(),ry=fr()*6.3;
      if(near(x,z)||ds[gIdx(x,z)]<W+8.5||slopeAt(x,z)>0.75||wn(x/90,z/90)<-0.22||ponds.some(p=>Math.hypot(x-p.x,z-p.z)<p.r*1.4))continue;
      const s=0.6+v*0.75;trees.push({x,y:groundY(x,z,0.8),z,s,sy:s*(0.95+v2*0.6),ry,kind:0,c:null})}
    // ploughed snow banks down both sides, lumpy, left out at bridges, crowds and where another part of the road passes close by
    // absolute-value noise gives rounded lumps with creases between them, like thrown snow
    const bn=perlin(hashStr(tr.code+'/banks')), cols=[-0.35,0.05,0.4,0.8,1.2,1.7,2.3,3,3.8,4.9,6.2], prof=[-0.2,0.22,0.6,0.88,1.02,1.05,0.95,0.75,0.5,0.22,-0.35], SUB=4, C=cols.length;
    for(const sd of[-1,1]){const bp=[],bc=[],bu=[],bi=[],rows=n*SUB, LEN=SUB*24, part=[], sel=[0,2,4,5,7,9,10], ok=new Float32Array(rows+1);
      for(let q=0;q<=rows;q++){const j=EX+q/SUB,a=Math.floor(j),k=Math.min(Math.round(q/SUB),n),x=px[k]+tz[k]*sd*(W+2.5),z=pz[k]-tx[k]*sd*(W+2.5);let g=!bridge[a]&&!tr.features.some(f=>Math.abs(f.i-30-k)<7)&&lim[sd>0?1:0][Math.min(a,M-1)]>W+6.5&&!zones.some(q=>Math.hypot(x-q.x,z-q.z)<q.r+2)&&!ponds.some(p=>p.i!=null&&Math.hypot(x-p.x,z-p.z)<p.r*1.05+13);   // open view over the roadside lakes
        if(g){const cx=Math.floor(x/RG),cz=Math.floor(z/RG);for(let u=-1;u<=1&&g;u++)for(let v=-1;v<=1&&g;v++)for(const h of roadGrid.get((cx+u)+','+(cz+v))||[])if(Math.abs(h-k)>9&&Math.abs(h-k)<n-9&&Math.hypot(x-px[h],z-pz[h])<W+5){g=false;break}} ok[q]=g?1:0}
      const soft=ok.map((_,q)=>{let m=1;for(let o=-9;o<=9;o++)if(!ok[clamp(q+o,0,rows)])m=Math.min(m,Math.abs(o)/10);return m});
      for(let q=0;q<=rows;q++){const j=EX+q/SUB,a=Math.floor(j),b=Math.min(a+1,M-1),f=j-a,mx=(A,B)=>A+(B-A)*f,cx=mx(ex[a],ex[b]),cz=mx(ez[a],ez[b]),cy=mx(ey[a],ey[b]),ux=mx(etx[a],etx[b]),uz=mx(etz[a],etz[b]);
        for(let c=0;c<C;c++){const o=(W+cols[c])*sd,x=cx+uz*o,z=cz-ux*o,lump=0.3+1.15*Math.abs(bn(x/2.7,z/2.7))+0.8*Math.abs(bn(x/1.2+30,z/1.2))+0.6*bn(x/15,z/15+8),e=prof[c]<0?-0.35:prof[c]*Math.max(0.15,lump)*1.75*soft[q]-(1-soft[q])*0.4;
          const base=Math.max(terrainY(x,z),cy+liftAt(o)); bp.push(x,base+e,z);bu.push(x/5,z/5);const w=clamp(0.9+e*0.12,0.8,1);bc.push(hiC.r*w,hiC.g*w,hiC.b*w);
          if(q<rows&&c<C-1&&(soft[q]>0||soft[q+1]>0)){const v=q*C+c;const o=(part[Math.floor(q/LEN)]??=[[],[]])[0];sd>0?o.push(v,v+C,v+1,v+1,v+C,v+C+1):o.push(v,v+1,v+C,v+1,v+C+1,v+C)}}}
      // the coarse version for the distance: every fourth row, seven columns of eleven, on the same points
      for(let q=0;q<rows;q+=4)if(soft[q]>0||soft[Math.min(q+4,rows)]>0){const o=part[Math.floor(q/LEN)]?.[1];if(o)for(let c=0;c<sel.length-1;c++){const a=q*C+sel[c],b=q*C+sel[c+1],e=Math.min(q+4,rows)*C;const a2=e+sel[c],b2=e+sel[c+1];sd>0?o.push(a,a2,b,b,a2,b2):o.push(a,b,a2,b,b2,a2)}}
      for(const o of part)if(o)bi.push(...o[0]);
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(bp,3));g.setAttribute('color',new THREE.Float32BufferAttribute(bc,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(bu,2));g.setIndex(bi);g.computeVertexNormals();
      const bank=new THREE.Mesh(g,snowy(new THREE.MeshStandardMaterial({vertexColors:true,map:grassTex,roughness:0.9})));
      for(const o of part)if(o){const [hi,lo]=o.map(I=>{const m=new THREE.Mesh(share(g,I),bank.material);m.name='bank';m.castShadow=m.receiveShadow=true;m.userData.solo=true;stage.add(m);return m}),b=hi.geometry.boundingSphere.center;lo.castShadow=false;bankLods.push({hi,lo,x:b.x,z:b.z})}}
  }
  const kindA=trees.filter(t=>!t.kind), kindB=trees.filter(t=>t.kind);
  // darker, needle-covered ground under the trees (at most four steps per terrain point)
  const under=new Uint8Array(NX*(nz+1));
  for(const t of trees){const v=gIdx(t.x,t.z);if(under[v]++<4)for(let k=0;k<3;k++)tc[v*3+k]*=0.88}
  tg.attributes.color.needsUpdate=true;
  const groundAt=(x,z)=>{const v=gIdx(x,z);return new THREE.Color(tc[v*3],tc[v*3+1],tc[v*3+2])};   // grass and bushes take the ground's own colour
  kindA.forEach(t=>t.c=shade(biome.tree,0.08));
  // smooth, slightly irregular shapes with baked darkening toward the base read as premium rather than low poly
  const leaf=amt=>windy(new THREE.MeshStandardMaterial({name:'leaf',color:0xffffff,vertexColors:true,roughness:0.85}),amt);
  const bark=c=>new THREE.MeshStandardMaterial({color:c,roughness:0.95});
  const trunk=(r0,r1,h)=>new THREE.CylinderGeometry(r0,r1,h,9).translate(0,h/2,0);
  const blobCrown=(r0,y,seed)=>organic(new THREE.IcosahedronGeometry(r0,3),0.12,seed).translate(0,y,0);
  const B=n=>sceneryGeo(n+'Leaves','soft'), T=n=>sceneryGeo(n+'Trunk');
  // trees more than 40 m from the road use the lighter Lo models from Blender: they're small on screen, and it frees the budget for detail up close
  // roadside trees: each 200 m tile is built twice, with the low model and the distant one; past LOD_D the distant one is drawn (no shadows needed there)
  const lodTiles=(geo,farGeo,m,list,cast)=>{if(!farGeo||list.length<=30){instanced(geo,m,list,cast);return}
    const tiles=new Map();for(const t of list){const k=Math.floor(t.x/200)+','+Math.floor(t.z/200);if(!tiles.has(k))tiles.set(k,[]);tiles.get(k).push(t)}
    for(const l of tiles.values())lodPairs.push([one(geo,m,l,cast),one(farGeo,m,l,false)])};
  const isFar=t=>LITE||quality==='low'||ds[gIdx(t.x,t.z)]>40, lod=(near,far,farthest,m,list,cast)=>{if(RICH){field([[near,9],[far,farthest===false?40:26],[farthest||null,Infinity]],m,list,cast!==false);return}instanced(near,m,list.filter(t=>!isFar(t)),cast);lodTiles(far??near,farthest||null,m,list.filter(t=>isFar(t)&&!t.far),cast);if(farthest!==false)instanced(farthest??far??near,m,list.filter(t=>t.far),false)};
  // far pines and spruces skip the trunk: their branches reach the ground
  const TL=(n,bare)=>[T(n),sceneryGeo(n+'TrunkLo'),bare?false:null], BL=n=>[B(n),sceneryGeo(n+'LeavesLo','soft'),sceneryGeo(n+'LeavesFar','soft')];
  if(biome.blob){
    if(scenery){lod(...BL('Acacia'),leaf(0.03),kindA);lod(...TL('Acacia'),bark(0xa08a72),kindA)}else{
    instanced(shadeByHeight(mergeGeometries([blobCrown(2.2,3.4,1),blobCrown(1.5,4.5,2).translate(1.1,0,0.3),blobCrown(1.3,4.0,3).translate(-1,0,-0.4)]),1.5,5.5),leaf(0.03),kindA);
    instanced(trunk(0.25,0.38,2.4),bark(0x6a4a34),kindA)}
    kindB.forEach(t=>t.c=shade(0x5f8a4c,0.06));   // cactus: a trunk and two arms with rounded tops
    const arm=(x,y0,h,r)=>[new THREE.CylinderGeometry(r,r,h,10).translate(x,y0+h/2,0),new THREE.SphereGeometry(r,10,6,0,Math.PI*2,0,Math.PI/2).translate(x,y0+h,0)];
    const cactus=mergeGeometries([...arm(0,0,5,0.45),...arm(1.0,2.3,1.6,0.3),...arm(-0.9,2.8,1.3,0.28),new THREE.CylinderGeometry(0.3,0.3,1.0,10).rotateZ(Math.PI/2).translate(0.5,2.4,0),new THREE.CylinderGeometry(0.28,0.28,0.9,10).rotateZ(Math.PI/2).translate(-0.45,2.9,0)].map(g=>{g.deleteAttribute('uv');return g}));
    // Lite/Low: the simple built cactus (~0.4k triangles) instead of the modelled one (1.6k); ~380 of them were the biggest triangle cost
    const sag=LITE||quality==='low'?null:sceneryGeo('Saguaro'); instanced(sag??cactus,new THREE.MeshStandardMaterial({name:'cactus',color:0xffffff,vertexColors:!!sag,roughness:0.7}),kindB);
  } else {
    const tier=(r0,h,y,seed)=>organic(new THREE.ConeGeometry(r0,h,14,3),0.06,seed).translate(0,y,0);
    const pine=shadeByHeight(mergeGeometries([tier(2.7,3.6,3.4,1),tier(2.2,3.2,5.0,2),tier(1.7,2.8,6.5,3),tier(1.1,2.4,7.9,4)]),1.5,9.2,0.58);
    let all=biome.name==='Alpine'?trees:kindA; all.forEach(t=>t.c??=shade(biome.tree,0.08));
    if(RICH){
      const alp=biome.name==='Alpine',broad=alp||!scenery?[]:all.filter(t=>Math.abs(Math.sin(t.x*12.99+t.z*78.23)*43758.5)%1<0.35),set=new Set(broad),pines=(alp?all:trees).filter(t=>!set.has(t));
      broad.forEach(t=>t.c=shade(0x4f7a32,0.1)); if(broad.length){lod(...BL('Broadleaf'),leaf(0.03),broad); lod(...TL('Broadleaf'),bark(0x5e4632),broad)}
      const fr=rngFrom(tr.code+'/firs');pines.forEach(t=>{const w=0.78+fr()*0.4;t.c=new THREE.Color(w*(0.96+fr()*0.1),w,w*(0.94+fr()*0.12));t.s*=0.92;t.sy*=0.94});
      const k=plantFirs(pines,alp,night),tiles=new Map();
      for(const t of pines){const q=Math.floor(t.x/200)+','+Math.floor(t.z/200);if(!tiles.has(q))tiles.set(q,[]);tiles.get(q).push(t)}
      for(const l of tiles.values()){const m=one(k.farGeo,k.farMat,l,false);m.userData.noAO=m.userData.keep=true}
    } else if(scenery){
      // Forest mixes in broadleaf trees (picked from the position, so the rest of the stage's random layout stays the same)
      const broad=biome.name==='Alpine'?[]:all.filter(t=>Math.abs(Math.sin(t.x*12.99+t.z*78.23)*43758.5)%1<0.35); all=all.filter(t=>!broad.includes(t));
      broad.forEach(t=>t.c=shade(0x4f7a32,0.1));
      lod(...BL('Pine'),leaf(0.035),all); lod(...TL('Pine',1),bark(0x5a4030),all);
      lod(...BL('Broadleaf'),leaf(0.03),broad); lod(...TL('Broadleaf'),bark(0x5e4632),broad);
      if(biome.name==='Alpine') lod(sceneryGeo('PineSnow','up'),sceneryGeo('PineSnowLo','up'),sceneryGeo('PineSnowFar','up'),windy(new THREE.MeshStandardMaterial({color:0xf4f7fa,vertexColors:true,roughness:0.6}),0.035),all,false);
      else{kindB.forEach(t=>t.c=shade(0x325b3a,0.06)); lod(...BL('Spruce'),leaf(0.03),kindB); lod(...TL('Spruce',1),bark(0x4a3628),kindB)}
    } else {
    instanced(pine,leaf(0.035),all);
    instanced(trunk(0.22,0.34,2.2),bark(0x5a4030),all);
    if(biome.name==='Alpine') instanced(mergeGeometries([tier(1.05,1.3,8.3,5),organic(new THREE.ConeGeometry(1.85,0.5,14,1),0.06,6).translate(0,6.55,0)]),windy(new THREE.MeshStandardMaterial({color:0xf4f7fa,roughness:0.6}),0.035),all,false);   // snow on the tips
    else{ // spruces: slimmer, taller and darker than the pines, so the forest has two silhouettes in one family
      kindB.forEach(t=>t.c=shade(0x325b3a,0.06));
      instanced(shadeByHeight(mergeGeometries([tier(1.9,3.2,3.0,5),tier(1.6,3.0,4.4,6),tier(1.3,2.8,5.8,7),tier(1.0,2.6,7.2,8),tier(0.65,2.4,8.6,9)]),1.5,9.8,0.45),leaf(0.03),kindB);
      instanced(trunk(0.16,0.26,2.0),bark(0x4a3628),kindB);
    }}
  }
  if(biome.tuft){   // grass tufts along the verges: cheap detail that makes the road edge read at speed
    const tuft=mergeGeometries([0,1,2,3,4].map(k=>new THREE.ConeGeometry(0.06,0.7+(k%2)*0.3,4).rotateZ((k-2)*0.28).translate((k-2)*0.1,0.4,(k%2-0.5)*0.12)));
    const tufts=place(ULTRA?700:LITE?2000:scenery?(quality==='ultra'?8000:isHi()?5000:3000):3600,W+1.2,26,(x,y,z)=>({x,y:y+0.1,z,s:0.6+r()*0.9,ry:r()*6.3,c:(biome.blob?new THREE.Color(biome.tuft).lerp(SAND,0.25):groundAt(x,z)).multiplyScalar(1.05+r()*0.3).offsetHSL(0.012,0.05,0)}));
    // tufts growing right up to and just over the road edge, so the road doesn't end in one clean line
    if(scenery)for(let j=EX;j<=EX+n;j++){if(bridge[j]||r()>(ULTRA?0.12:LITE?0.3:isHi()?0.9:0.45))continue;
      const sd=r()<0.5?-1:1, o=sd*Math.min(W-0.4+r()*1.6,lim[sd>0?1:0][j]-0.2), f=(r()-0.5)*STEP, x=ex[j]+etz[j]*o+etx[j]*f, z=ez[j]-etx[j]*o+etz[j]*f;
      tufts.push({x,y:ey[j]+liftAt(o)+0.05,z,s:0.35+r()*0.4,ry:r()*6.3,c:(biome.blob?new THREE.Color(biome.tuft).lerp(SAND,0.25):groundAt(x,z)).multiplyScalar(1.05+r()*0.3).offsetHSL(0.012,0.05,0)})}
    for(const p of ponds)for(let q=0;q<70;q++){const a=r()*6.3,d=p.r*(0.92+r()*0.25),x=p.x+Math.cos(a)*d,z=p.z+Math.sin(a)*d,s=0.9+r()*0.6;   // reeds round the water
      tufts.push({x,y:terrainY(x,z),z,s,sy:s*3.2,ry:r()*6.3,c:new THREE.Color(0x4f6d2e).offsetHSL(0,0,(r()-0.5)*0.1)})}
    const grassGeo=sceneryGeo('Grass','up');
    instanced(grassGeo??tuft,grassGeo?windy(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9,side:THREE.DoubleSide}),0.18,0.1):windy(mat(0xffffff),0.12),tufts,false);
    // low shrubs between the verge and the tree line, tinted from the ground and the trees
    const treeC=new THREE.Color(biome.blob?0x9aa77a:biome.tree), bushes=place(260,W+7,70,(x,y,z)=>{const s=0.55+r()*0.8;return{x,y:groundY(x,z,0.9*s)-0.15,z,s,sy:s*(0.6+r()*0.2),ry:r()*6.3,c:groundAt(x,z).lerp(treeC,0.55).multiplyScalar(1.05+r()*0.3)}});
    instanced(sceneryGeo(LITE||quality==='low'?'BushLo':'Bush','soft')??shadeByHeight(organic(new THREE.IcosahedronGeometry(1.1,2),0.16,21),-0.6,0.9,0.55),leaf(0.02),bushes,true,false,RICH?sceneryGeo('BushLo','soft'):null);
  } else if(scenery){   // Alpine: sparse dry grass poking up through the snow, so the white verge still reads at speed
    const straw=new THREE.Color(0xa8986a), stalks=place(ULTRA?300:LITE?700:quality==='ultra'?2200:isHi()?1400:900,W+1.5,30,(x,y,z)=>({x,y:y+0.02,z,s:0.4+r()*0.45,ry:r()*6.3,c:straw.clone().multiplyScalar(0.8+r()*0.4)}));
    instanced(sceneryGeo('Grass','up'),windy(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9,side:THREE.DoubleSide}),0.18,0.1),stalks,false);
  }
  trees.forEach(t=>solid(t.x,t.z,(t.kind&&!biome.blob?0.3:0.55)*t.s));
  if(biome.name==='Forest'&&scenery){   // forest floor: ferns round the trees, fallen logs, stumps and wildflowers along the verges (own random stream, so the rest of the layout stays put)
    const fr=rngFrom(tr.code+'/floor'), ferns=[], logs=[], stumps=[], heads=[], stems=[], FL=[0xf4f1ea,0xf2c94c,0x9b7fd4,0xe58fb0,0xf4f1ea];
    for(const t of trees)if(!t.far)for(let q=fr()<0.55?1+Math.floor(fr()*3):0;q>0;q--){const a=fr()*6.3,d=1.2+fr()*2.8,x=t.x+Math.cos(a)*d,z=t.z+Math.sin(a)*d;
      if(!near(x,z)){const s=0.7+fr()*0.7;ferns.push({x,y:groundY(x,z,0.6)-0.05,z,s,ry:fr()*6.3,c:new THREE.Color(0x4f7d34).offsetHSL((fr()-0.5)*0.04,0,(fr()-0.5)*0.1)})}}
    const spot=(minO,maxO)=>{const i=Math.floor(fr()*n),sd=fr()<0.5?-1:1,o=minO+fr()*(maxO-minO);return [px[i]+tz[i]*o*sd,pz[i]-tx[i]*o*sd]};
    for(let q=0;q<160&&logs.length<40;q++){const [x,z]=spot(W+9,70),ry=fr()*6.3,s=0.7+fr()*0.6;
      if(near(x,z)||near(x+Math.cos(ry)*2.6*s,z-Math.sin(ry)*2.6*s)||near(x-Math.cos(ry)*2.6*s,z+Math.sin(ry)*2.6*s))continue;
      logs.push({x,y:groundY(x,z,2.4*s)-0.1,z,s,ry,c:new THREE.Color(0x6a4c34).offsetHSL(0,0,(fr()-0.5)*0.1)});for(const o of[-2,0,2])solid(x+Math.cos(ry)*o*s,z-Math.sin(ry)*o*s,0.45*s)}
    for(let q=0;q<200&&stumps.length<50;q++){const [x,z]=spot(W+7,60);if(near(x,z))continue;const s=0.7+fr()*0.6;stumps.push({x,y:groundY(x,z,0.6*s)-0.05,z,s,ry:fr()*6.3,c:new THREE.Color(0x6e5038)});solid(x,z,0.5*s)}
    for(let q=0;q<1400&&heads.length<700;q++){const [x,z]=spot(W+2.2,28);if(near(x,z))continue;const s=0.8+fr()*0.6,ry=fr()*6.3,y=groundY(x,z,0.3)+0.05;
      heads.push({x,y,z,s,ry,c:new THREE.Color(FL[Math.floor(fr()*FL.length)])});stems.push({x,y,z,s,ry,c:new THREE.Color(0x4a7a32)})}
    const vc=(r=0.85,name='')=>new THREE.MeshStandardMaterial({name,vertexColors:true,roughness:r});
    if(LITE)ferns.length=heads.length=stems.length=0;
    instanced(sceneryGeo('Fern','soft'),windy(new THREE.MeshStandardMaterial({name:'fern',vertexColors:true,roughness:0.85,side:THREE.DoubleSide}),0.06,0.1),ferns,false);
    instanced(sceneryGeo('Log'),vc(0.95,'log'),logs,true,false,RICH?rough(sceneryGeo('Log'),14):null); instanced(sceneryGeo('Stump'),vc(0.95,'stump'),stumps,true,false,RICH?rough(sceneryGeo('Stump'),9):null);
    instanced(sceneryGeo('FlowerStems','up'),new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide}),stems,false);
    instanced(sceneryGeo('FlowerHeads','up'),new THREE.MeshStandardMaterial({name:'flower',vertexColors:true,roughness:0.7,side:THREE.DoubleSide}),heads,false);
    const gold=new THREE.Color(0xd9a032); instanced(sceneryGeo('FlowerEyes','up'),new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.8}),heads.map(h=>({...h,c:gold})),false);
  }

  lakes.length=0; for(const p of ponds){const w=new THREE.Mesh(new THREE.CircleGeometry(p.r*1.45,48).rotateX(-Math.PI/2),biome.name==='Alpine'?
    new THREE.MeshStandardMaterial({color:0xcfe0ea,roughness:0.25}):new THREE.MeshStandardMaterial({color:0x2a4a4e,roughness:0.04,transparent:true,opacity:0.9}));   // ice, or still water that mirrors the sky
    w.position.set(p.x,p.y,p.z); w.receiveShadow=true; if(RICH)lakes.push(mirrored(w,p,biome.name==='Alpine')); stage.add(w)}
  puddles=[];   // puddles removed: their flat water discs cut into the car and the crowd when seen at an angle

  // warning boards 60 m before each jump or drop
  for(const f of tr.features){const k=Math.max(2,f.i-30);for(const s of[-1,1]){
    const g=new THREE.Group(), b=new THREE.Mesh(new THREE.PlaneGeometry(1.8,1.1),new THREE.MeshStandardMaterial({map:signTexture(f.type),side:THREE.DoubleSide}));
    b.position.y=2.05; b.castShadow=true; g.add(b); const p=new THREE.Mesh(new THREE.BoxGeometry(0.12,1.6,0.12).translate(0,0.8,0),mat(0x5a5a5a)); g.add(p);
    g.position.set(px[k]+tz[k]*(W+2.2)*s,py[k]-0.55,pz[k]-tx[k]*(W+2.2)*s);   // the verge is lower here, so the post starts below road level
    g.rotation.y=Math.atan2(tx[k],tz[k])+Math.PI; stage.add(g);
  }}
  // faceted, part-buried stones with their own shade each, instead of smooth grey blobs
  const stoneC=new THREE.Color(biome.blob?0xa2633a:0x8f8c86), rocks=place(280,W+2.5,40,(x,y,z)=>{const s=0.4+r()*1.8;return{x,y:groundY(x,z,0.8*s)-0.18*s,z,s,sy:s*(0.55+r()*0.35),ry:r()*6.3,c:stoneC.clone().offsetHSL((r()-0.5)*0.03,(r()-0.5)*0.05,(r()-0.5)*0.12)}});
  // two sculpted stones from Blender, a rounded boulder and a flatter layered slab, every other rock
  const rockGeo=sceneryGeo('Rock'), rock2=sceneryGeo('Rock2')??rockGeo, pebbleGeo=sceneryGeo('RockLo')??rockGeo, rockLo=RICH?sceneryGeo('RockLo'):null, rock2Lo=RICH?sceneryGeo('Rock2Lo'):null;
  // Alpine: snow settles on the upward faces; the vertex colour cancels the grey stone so the product comes out white
  if(rockGeo&&biome.name==='Alpine')for(const g of new Set([rockGeo,rock2,rockLo,rock2Lo].filter(Boolean))){const nm=g.attributes.normal,cl=g.attributes.color,k=new THREE.Color(0xf2f6fa); k.setRGB(k.r/stoneC.r,k.g/stoneC.g,k.b/stoneC.b);
    for(let i=0;i<nm.count;i++){const t=clamp((nm.getY(i)-0.78)/0.12,0,1);cl.setXYZ(i,cl.getX(i)+(k.r-cl.getX(i))*t,cl.getY(i)+(k.g-cl.getY(i))*t,cl.getZ(i)+(k.b-cl.getZ(i))*t)}}
  const rockMat=new THREE.MeshStandardMaterial({name:'rock',color:0xffffff,vertexColors:!!rockGeo,roughness:0.85,flatShading:!rockGeo});
  instanced(rockGeo??organic(new THREE.IcosahedronGeometry(1,1),0.28,11),rockMat,rocks.filter((t,i)=>!rockGeo||i%2===0),true,false,rockLo); instanced(rock2,rockMat,rocks.filter((t,i)=>rockGeo&&i%2===1),true,false,rock2Lo);
  rocks.forEach(t=>solid(t.x,t.z,0.85*t.s));
  // outcrops: big stones half sunk wherever the land is steep (Alpine ridges, Forest hillsides, the foot of Canyon cliffs), so slopes show bare rock
  if(rockGeo){const cr=rngFrom(tr.code+'/crags'), crags=[];
    for(let t=0;t<6000&&crags.length<(biome.name==='Alpine'?260:160);t++){const x=x0+40+cr()*(x1-x0-80), z=z0+40+cr()*(z1-z0-80);
      if(ds[gIdx(x,z)]<W+20||slopeAt(x,z)<0.4||zones.some(q=>Math.hypot(x-q.x,z-q.z)<q.r+6))continue;
      const s=3+cr()*cr()*7; crags.push({x,y:groundY(x,z,s)-0.3*s,z,s,sy:s*(0.6+cr()*0.5),ry:cr()*6.3,rx:(cr()-0.5)*0.3,c:stoneC.clone().offsetHSL((cr()-0.5)*0.03,(cr()-0.5)*0.05,(cr()-0.5)*0.12)})}
    const bare=biome.name==='Alpine';   // Alpine crags stay bare grey (fresh copies without the snow caps): dark rock showing through the white slopes
    instanced(bare?sceneryGeo('Rock'):rockGeo,rockMat,crags.filter((t,i)=>i%2===0),true,false,RICH&&bare?sceneryGeo('RockLo'):rockLo); instanced(bare?sceneryGeo('Rock2'):rock2,rockMat,crags.filter((t,i)=>i%2===1),true,false,RICH&&bare?sceneryGeo('Rock2Lo'):rock2Lo); crags.forEach(t=>solid(t.x,t.z,0.85*t.s))}
  // loose stones thrown to the edges of gravel roads, so the edge isn't one clean line; too small to hit
  if(rockGeo){const pebbles=[],gravelC=new THREE.Color(SURF.gravel.col).lerp(stoneC,0.8);
    for(let j=EX;j<=EX+n;j++){if(surf[j-EX]!=='gravel'||bridge[j]||r()>(ULTRA?0.1:LITE?0.3:isHi()?0.7:0.3))continue;
      const sd=r()<0.5?-1:1, o=sd*Math.min(W-0.5+r()*2,lim[sd>0?1:0][j]-0.2), f=(r()-0.5)*STEP, s=0.12+r()*r()*0.32;
      pebbles.push({x:ex[j]+etz[j]*o+etx[j]*f,y:ey[j]+liftAt(o)-s*0.2,z:ez[j]-etx[j]*o+etz[j]*f,s,sy:s*0.6,ry:r()*6.3,c:gravelC.clone().multiplyScalar(0.55+r()*0.6)})}
    instanced(pebbleGeo,new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:0.9}),pebbles,false)}
  if(biome.blob&&scenery){
    const cr=rngFrom(tr.code+'/canyon'), clearOf=(x,z,R)=>{const g=Math.ceil((R+W+4)/RG),cx=Math.floor(x/RG),cz=Math.floor(z/RG);
      for(let a=-g;a<=g;a++)for(let b=-g;b<=g;b++)for(const k of roadGrid.get((cx+a)+','+(cz+b))||[])if(Math.hypot(x-px[k],z-pz[k])<R+W+4)return false;return !zones.some(q=>Math.hypot(x-q.x,z-q.z)<q.r+R)};
    const forms=(count,rMin,rMax,offMax,hMul)=>{const out=[];for(let t=0;t<count*20&&out.length<count;t++){
      const s=rMin+cr()*(rMax-rMin), i=Math.floor(cr()*n), sd=cr()<0.5?-1:1, off=W+s+6+cr()*offMax, x=px[i]+tz[i]*off*sd, z=pz[i]-tx[i]*off*sd;
      if(!clearOf(x,z,s*1.15))continue;
      out.push({x,y:groundY(x,z,s*0.9)-0.5,z,s,sy:s*hMul*(0.7+cr()*0.6),ry:cr()*6.3,c:new THREE.Color(biome.rock).lerp(SAND,cr()*0.35).offsetHSL((cr()-0.5)*0.02,0,(cr()-0.5)*0.08)})}return out};
    const buttes=forms(26,9,22,110,0.75), spires=forms(30,2.5,5.5,60,1.1), rockMat=new THREE.MeshStandardMaterial({name:'mesa',vertexColors:true,roughness:0.92});
    instanced(sceneryGeo('Butte'),rockMat,buttes); instanced(sceneryGeo('Spire'),rockMat,spires);
    // big rocks go in every 10 m collision cell they cover (the car only checks cells next to its own)
    for(const t of [...buttes,...spires]){const R=0.95*t.s,o={x:t.x,z:t.z,r:R};for(let a=Math.floor((t.x-R)/10)-1;a<=Math.floor((t.x+R)/10)+1;a++)for(let b=Math.floor((t.z-R)/10)-1;b<=Math.floor((t.z+R)/10)+1;b++){const k=a+','+b;if(!obstacles.has(k))obstacles.set(k,[]);obstacles.get(k).push(o)}}
  }
  // marker posts every 20 m, red on the outside of bends so you can read the corner from above
  const posts=[], white=new THREE.Color(0xf2eee6), red=new THREE.Color(0xd8352a);
  for(let i=4;i<n-4;i+=10)for(const s of[-1,1]){
    const bend=tx[i-4]*tz[i+4]-tz[i-4]*tx[i+4];          // sign tells which way the road turns
    posts.push({x:px[i]+tz[i]*(W+1.6)*s,y:py[i]-0.5,z:pz[i]-tx[i]*(W+1.6)*s,s:1,ry:Math.atan2(tx[i],tz[i]),c:Math.abs(bend)>0.08&&Math.sign(bend)===s?red:white});
  }
  // slim delineator: the instance colour paints the post, the band near the top stays dark
  instanced(sceneryGeo('Marker')??mergeGeometries([tintGeo(new RoundedBoxGeometry(0.14,1.45,0.11,2,0.03).translate(0,0.725,0),1),tintGeo(new THREE.BoxGeometry(0.145,0.2,0.115).toNonIndexed().translate(0,1.12,0),0.06)]),
    new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.55}),posts);

  // straw bales on the outside of sharp bends that have no crowd: a classic rally sight, and they mark the corner
  const bales=[], crowded=spots.slice(0,14); let lastB=-99;
  for(let i=tr.start+30;i<tr.finish-10;i++){
    const b=tr.bendAt(i);
    if(Math.abs(b)<0.22||Math.abs(b)<Math.abs(tr.bendAt(i-1))||Math.abs(b)<Math.abs(tr.bendAt(i+1))||i-lastB<40||crowded.some(q=>Math.abs(q.i-i)<30))continue;
    lastB=i; const s=Math.sign(b);
    for(let k=i-6;k<=i+6;k++){const off=W+2.7,x=px[k]+tz[k]*off*s,z=pz[k]-tx[k]*off*s;
      bales.push({x,y:groundY(x,z,1)+0.2,z,s:1,ry:Math.atan2(tx[k],tz[k])+(r()-0.5)*0.12,c:new THREE.Color(0xd6bd72).offsetHSL((r()-0.5)*0.02,0,(r()-0.5)*0.08)}); solid(x,z,0.6)}
  }
  instanced(sceneryGeo('Bale')??organic(new RoundedBoxGeometry(0.55,0.42,1.15,2,0.07),0.03,31),Object.assign(vmat(0xffffff,!!sceneryGeo('Bale')),{name:'bale'}),bales,true,false,RICH&&sceneryGeo('Bale')?rough(sceneryGeo('Bale'),9):null);
  // start area: event gazebos and a row of flags, so the stage opens like an event rather than a test scene
  const at=(k,off,s)=>[px[k]+tz[k]*off*s,pz[k]-tx[k]*off*s], flagC=[0xff7a1a,0x1c1e22,0xf2eee6].map(c=>new THREE.Color(c));
  for(const [k,s,col] of[[tr.start-2,-1,0x1c1e22],[tr.start+4,-1,0xf2eee6],[tr.start+1,1,0x1c1e22]]){
    const [x,z]=at(k,W+5.5,s), g=new THREE.Group(); g.position.set(x,terrainY(x,z),z); g.rotation.y=Math.atan2(tx[k],tz[k]);
    const tRoof=sceneryGeo('TentRoof'), parts=tRoof?[[tRoof,vmat(col,true,true)],[sceneryGeo('TentValance'),vmat(0xff7a1a,true,true)],[sceneryGeo('TentLegs'),vmat(0x9aa0a6,true)]]:[[new THREE.ConeGeometry(2.25,0.75,4,1).rotateY(Math.PI/4).translate(0,2.75,0),mat(col)],[new THREE.CylinderGeometry(2.25,2.25,0.28,4,1,true).rotateY(Math.PI/4).translate(0,2.24,0),new THREE.MeshStandardMaterial({color:0xff7a1a,roughness:0.8,side:THREE.DoubleSide})]];
    if(!tRoof)for(const lx of[-1.55,1.55])for(const lz of[-1.55,1.55])parts.push([new THREE.CylinderGeometry(0.035,0.035,2.4,6).translate(lx,1.2,lz),mat(0x9aa0a6)]);
    for(const [geo,m] of parts){const o=new THREE.Mesh(geo,m);o.castShadow=o.receiveShadow=true;g.add(o)}
    stage.add(g); solid(x,z,2);
  }
  const poles=[],flags=[]; let fj=0;
  for(let k=Math.max(1,tr.start-4);k<=tr.start+12;k+=4)for(const s of[-1,1]){const [x,z]=at(k,W+3.4,s),y=terrainY(x,z);
    poles.push({x,y,z,s:1,ry:0}); flags.push({x,y,z,s:1,ry:Math.atan2(tx[k],tz[k])+Math.PI/2,c:flagC[fj++%3]}); solid(x,z,0.15)}
  instanced(new THREE.CylinderGeometry(0.03,0.03,3.2,6).translate(0,1.6,0),mat(0xd9d6cf),poles);
  instanced(new THREE.PlaneGeometry(0.9,0.6,6,1).translate(0.47,2.85,0),flagMat,flags,false);

  // chevron boards on the outside of hairpins, pointing the way the road turns, so tight corners read from a distance
  let lastH=-99;
  for(let i=tr.start+20;i<tr.finish-6;i++){
    const b=tr.bendAt(i);
    if(Math.abs(b)<0.5||Math.abs(b)<Math.abs(tr.bendAt(i-1))||Math.abs(b)<Math.abs(tr.bendAt(i+1))||i-lastH<25)continue;
    lastH=i; const s=Math.sign(b), mt=new THREE.MeshStandardMaterial({map:chevronTexture(s>0),roughness:0.6});
    for(const k of[i-5,i,i+5]){const off=W+4.2,x=px[k]+tz[k]*off*s,z=pz[k]-tx[k]*off*s,g=new THREE.Group();
      const board=new THREE.Mesh(new THREE.PlaneGeometry(1.5,0.75),mt); board.position.y=1.55; board.castShadow=true; g.add(board);
      for(const lx of[-0.55,0.55]){const p=new THREE.Mesh(new THREE.BoxGeometry(0.07,1.4,0.07).translate(lx,0.7,-0.03),mat(0x5a5a5a));g.add(p)}
      g.position.set(x,terrainY(x,z)-0.1,z); g.rotation.y=Math.atan2(-tx[i-8],-tz[i-8]); stage.add(g); solid(x,z,0.4)}
  }
  // chequered finish line painted across the road, following its crown so it sits flat on the surface
  { const f=tr.finish, cv=document.createElement('canvas'); cv.width=cv.height=64; const g=cv.getContext('2d');
    g.fillStyle='#f2eee6';g.fillRect(0,0,64,64);g.fillStyle='#16181b';g.fillRect(0,0,32,32);g.fillRect(32,32,32,32);
    const tex=new THREE.CanvasTexture(cv); tex.wrapS=tex.wrapT=THREE.RepeatWrapping; tex.magFilter=THREE.NearestFilter; tex.colorSpace=THREE.SRGBColorSpace; tex.anisotropy=8;
    const xs=[-W+0.3,-2.3,-1,0,1,2.3,W-0.3], ys=[0.05,0.07,0.06,0.1,0.06,0.07,0.05], pos=[],uv=[],idx=[];
    for(let r=0;r<3;r++){const j=f-1+r;for(let a=0;a<xs.length;a++){pos.push(tr.px[j]+tr.tz[j]*xs[a],tr.py[j]+ys[a]+0.03,tr.pz[j]-tr.tx[j]*xs[a]);uv.push(xs[a]/2,r*STEP/2);
      if(r<2&&a<xs.length-1){const q=r*xs.length+a;idx.push(q,q+xs.length,q+1,q+1,q+xs.length,q+xs.length+1)}}}
    const geo=new THREE.BufferGeometry(); geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); geo.setIndex(idx); geo.computeVertexNormals();
    const line=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({map:tex,roughness:0.8,polygonOffset:true,polygonOffsetFactor:-2,side:THREE.DoubleSide})); line.receiveShadow=true; stage.add(line); }
  arch(tr,tr.start+4,'START'); tr.cps.forEach((i,k)=>arch(tr,i,'SPLIT '+(k+1))); arch(tr,tr.finish,'FINISH',true);
  if(RICH){tile(terrain,180);tile(road,180);batchProps()}
}
const signCache={};
function signTexture(type){
  if(signCache[type])return signCache[type];
  const c=document.createElement('canvas');c.width=192;c.height=118;const g=c.getContext('2d');
  g.fillStyle='#f2c230';g.fillRect(0,0,192,118);g.strokeStyle='#151714';g.lineWidth=8;g.strokeRect(6,6,180,106);
  g.fillStyle='#151714';g.font='900 44px Archivo,system-ui,sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(type==='jump'?'JUMP':'DROP',96,62);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return signCache[type]=t;
}
function chevronTexture(right){   // three orange chevrons on black, pointing right (or left)
  const key='chev'+right; if(signCache[key])return signCache[key];
  const c=document.createElement('canvas');c.width=256;c.height=128;const g=c.getContext('2d');
  g.fillStyle='#16181b';g.fillRect(0,0,256,128);g.fillStyle='#ff7a1a';
  for(let k=0;k<3;k++){const x=48+k*64;g.beginPath();
    if(right){g.moveTo(x,14);g.lineTo(x+34,64);g.lineTo(x,114);g.lineTo(x+20,114);g.lineTo(x+54,64);g.lineTo(x+20,14)}
    else{g.moveTo(x+54,14);g.lineTo(x+20,64);g.lineTo(x+54,114);g.lineTo(x+34,114);g.lineTo(x,64);g.lineTo(x+34,14)}
    g.fill()}
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return signCache[key]=t;
}
let crowd=null; const crowdDummy=new THREE.Object3D();
// a few birds circling high over the stage ahead; when the car leaves them behind they move on ahead again
const birdGeo=new THREE.BufferGeometry(); birdGeo.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0.18, -0.65,0.22,-0.05, 0,0,-0.12, 0,0,0.18, 0,0,-0.12, 0.65,0.22,-0.05],3));
const birds=new THREE.InstancedMesh(birdGeo,new THREE.MeshBasicMaterial({color:0x2b2a28,side:THREE.DoubleSide}),9); birds.frustumCulled=false; scene.add(birds);
const flock=[...Array(9)].map((_,i)=>({r:14+i*3.1%17,h:34+i*7%15,sp:(0.22+i%3*0.05)*(i%4?1:-1),ph:i*2.3})), flockC=new THREE.Vector3(1e9,0,0), bM=new THREE.Matrix4(), bQ=new THREE.Quaternion(), bS=new THREE.Vector3(), bP=new THREE.Vector3(), bE=new THREE.Euler();
function animateBirds(t){
  if(flockC.distanceTo(camera.position)>320)flockC.set(car.x+Math.sin(car.h)*150,car.y,car.z+Math.cos(car.h)*150);
  flock.forEach((b,i)=>{const a=t*b.sp+b.ph; bP.set(flockC.x+Math.cos(a)*b.r,flockC.y+b.h+Math.sin(t*0.4+b.ph)*3,flockC.z+Math.sin(a)*b.r);
    bQ.setFromEuler(bE.set(0,-a+(b.sp>0?0:Math.PI),Math.sin(t*0.7+b.ph)*0.3)); bS.set(2.6,Math.sin(t*7+b.ph*3)*2.6,2.6);   // flap by squashing the wings through level
    birds.setMatrixAt(i,bM.compose(bP,bQ,bS))}); birds.instanceMatrix.needsUpdate=true;
}
// something in the air per biome: snow falling in Alpine, a few leaves in Forest, dust blowing sideways in Canyon. Flakes are fixed in
// the world, drift and sway, and wrap into a box between the camera and the car
const AIR={Alpine:{n:1400,c:0xffffff,size:0.3,op:0.9,fall:1.1,wind:0},Forest:{n:160,c:0x9a7a3a,size:0.28,op:0.85,fall:0.6,wind:0.3},Canyon:{n:500,c:0xd8b483,size:0.5,op:0.35,fall:0.05,wind:3}};
const STORM={c:0xffffff,size:0.6,op:0.95,fall:3,wind:10};   // Alpine snowstorm: thicker, faster, blowing sideways
const SNOWN=2400, snowP=new Float32Array(SNOWN*3), flakes=[...Array(SNOWN)].map(()=>[Math.random()*70,Math.random()*36,Math.random()*70,Math.random()*6.3,0.7+Math.random()*0.6]);
const snowGeo=new THREE.BufferGeometry(); snowGeo.setAttribute('position',new THREE.BufferAttribute(snowP,3));
const snowPts=new THREE.Points(snowGeo,new THREE.PointsMaterial({color:0xffffff,size:0.3,map:puffTexture(),transparent:true,opacity:0.9,depthWrite:false})); snowPts.frustumCulled=false; snowPts.visible=false; scene.add(snowPts);
const wrap=(v,m)=>((v%m)+m)%m-m/2, snowC=new THREE.Vector3();
function animateSnow(t){
  snowPts.visible=!!snowOn; if(!snowOn)return; const A=snowOn; snowGeo.setDrawRange(0,A.n); snowPts.material.color.set(A.c).multiplyScalar(track?.night?0.3:1); snowPts.material.size=A.size; snowPts.material.opacity=A.op; snowC.set(car.x,car.y,car.z).lerp(camera.position,0.45);
  flakes.forEach((f,i)=>{if(i>=A.n)return;snowP[i*3]=snowC.x+wrap(f[0]+Math.sin(t*0.6+f[3])*0.7+t*A.wind*f[4]-snowC.x,70); snowP[i*3+1]=snowC.y+wrap(f[1]-t*A.fall*f[4]+Math.sin(t*1.3+f[3]*2)*A.wind*0.2-snowC.y,36); snowP[i*3+2]=snowC.z+wrap(f[2]+Math.cos(t*0.5+f[3])*0.7-snowC.z,70)});
  snowGeo.attributes.position.needsUpdate=true;
}
// rain: short streaks falling fast with a slant, fixed in the world and wrapped into a box round the camera like the snow
const RAINN=2600, rainP=new Float32Array(RAINN*6), drops=[...Array(RAINN)].map(()=>[Math.random()*60,Math.random()*30,Math.random()*60,0.85+Math.random()*0.3]);
const rainGeo=new THREE.BufferGeometry(); rainGeo.setAttribute('position',new THREE.BufferAttribute(rainP,3));
const rainLines=new THREE.LineSegments(rainGeo,new THREE.LineBasicMaterial({color:0xd4dde6,transparent:true,opacity:0.38,depthWrite:false})); rainLines.frustumCulled=false; rainLines.visible=false; scene.add(rainLines);
let rainOn=0;   // drops in use; 0 = dry
// thunderstorms: in the rain a bolt lights everything up every 7 to 19 s (a flash and a flicker, never with reduced motion), then thunder
let nextBolt=-1, flash=0; const calm=matchMedia('(prefers-reduced-motion: reduce)'), boltEl=document.getElementById('bolt');
function lightning(t,dt){
  if(track?.weather!=='rain'||(state!=='race'&&state!=='count'))nextBolt=-1;
  else{if(nextBolt<0)nextBolt=t+4+Math.random()*4;
    if(t>nextBolt){nextBolt=t+7+Math.random()*12; if(!calm.matches){flash=1;setTimeout(()=>flash=Math.max(flash,0.75),150)} setTimeout(()=>thunder(0.6+Math.random()*0.4),500+Math.random()*1800)}}
  if(boltEl&&(flash>0||boltEl.style.opacity)){flash=Math.max(0,flash-dt*3.5); boltEl.style.opacity=flash>0?(flash*0.38).toFixed(3):''; renderer.toneMappingExposure=expBase*(1+flash*0.9)}
}
function animateRain(t){
  rainLines.visible=rainOn>0; if(!rainOn)return; rainGeo.setDrawRange(0,rainOn*2); rainLines.material.color.set(track?.night?0x56606c:0xd4dde6); snowC.set(car.x,car.y,car.z).lerp(camera.position,0.45);
  for(let i=0;i<rainOn;i++){const d=drops[i], x=snowC.x+wrap(d[0]+t*3-snowC.x,60), y=snowC.y+wrap(d[1]-t*24*d[3]-snowC.y,30), z=snowC.z+wrap(d[2]-snowC.z,60), k=i*6;
    rainP[k]=x;rainP[k+1]=y;rainP[k+2]=z;rainP[k+3]=x-0.12;rainP[k+4]=y+0.7;rainP[k+5]=z}
  rainGeo.attributes.position.needsUpdate=true;
}
function animateCrowd(t){   // people near the car jump up and down
  if(!crowd)return;
  for(const [list,m] of[[crowd.bodies,crowd.bm],[crowd.heads,crowd.hm]]){
    if(!m)continue; let dirty=false;
    list.forEach((p,i)=>{
      const near=Math.hypot(p.x-car.x,p.z-car.z)<55, hop=near?Math.max(0,Math.sin(t*9+p.ph))*0.35:0;
      if(!near&&!p.up)return; p.up=near;
      crowdDummy.position.set(p.x,p.y+hop,p.z); crowdDummy.rotation.set(0,p.ry,0); crowdDummy.scale.setScalar(p.s); crowdDummy.updateMatrix(); m.setMatrixAt(i,crowdDummy.matrix); dirty=true;
    });
    if(dirty)m.instanceMatrix.needsUpdate=true;
  }
}
function meshFrom(pos,col){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.computeVertexNormals();const m=new THREE.Mesh(g,sharedMat);m.receiveShadow=true;return m}
// gantry: two scaffold legs, a top tube and a printed banner (START, SPLIT n, FINISH)
const bannerCache={};
function bannerTexture(label,finish){
  if(bannerCache[label])return bannerCache[label];
  const c=document.createElement('canvas');c.width=1536;c.height=128;const g=c.getContext('2d');
  g.fillStyle='#16181b';g.fillRect(0,0,1536,128);
  if(finish){for(let x=0;x<1536;x+=32)for(let y=0;y<128;y+=32)if((x+y)/32%2){g.fillStyle='#f2eee6';g.fillRect(x,y,32,32)}g.fillStyle='#16181b';g.fillRect(488,0,560,128)}
  else{g.fillStyle='#ff7a1a';g.fillRect(0,114,1536,14)}
  g.fillStyle='#f2eee6';g.font='900 80px Archivo,system-ui,sans-serif';if('fontStretch' in g)g.fontStretch='expanded';g.textAlign='center';g.textBaseline='middle';g.fillText(label,768,finish?66:60);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return bannerCache[label]=t;
}
function arch(tr,i,label,finish=false){
  const g=new THREE.Group(), half=W+1.6, metal=new THREE.MeshStandardMaterial({color:0xb9bec4,metalness:0.7,roughness:0.35});
  const add=(geo,m,x,y)=>{const o=new THREE.Mesh(geo,m);o.position.set(x,y,0);o.castShadow=true;o.receiveShadow=true;g.add(o)};
  for(const s of[-1,1])add(new THREE.CylinderGeometry(0.13,0.13,7.6,12),metal,s*half,2.8);
  add(new THREE.CylinderGeometry(0.1,0.1,half*2+0.6,10).rotateZ(Math.PI/2),metal,0,6.55);
  const face=new THREE.MeshStandardMaterial({map:bannerTexture(label,finish),roughness:0.7}), edge=new THREE.MeshStandardMaterial({color:0x16181b,roughness:0.7});
  add(new THREE.BoxGeometry(half*2,1.1,0.08),[edge,edge,edge,edge,face,face],0,5.95);
  g.position.set(tr.px[i],tr.py[i],tr.pz[i]); g.rotation.y=Math.atan2(tr.tx[i],tr.tz[i]); stage.add(g);
}

// ---------- car ----------
// glossy clear-coat paint picks up the sky reflection, which is most of what makes the car read as premium
const paint=new THREE.MeshPhysicalMaterial({color:COLOURS[clamp(+store.get('colour')||0,0,COLOURS.length-1)],roughness:0.32,metalness:0.15,clearcoat:1,clearcoatRoughness:0.06});
const carRoot=new THREE.Group(), body=new THREE.Group(); carRoot.rotation.order='YXZ'; carRoot.add(body); scene.add(carRoot);
{const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d'),r=g.createRadialGradient(32,32,4,32,32,32);r.addColorStop(0,'rgba(0,0,0,0.75)');r.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=r;g.fillRect(0,0,64,64);
  blobShadow=new THREE.Mesh(new THREE.PlaneGeometry(2.6,5).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));blobShadow.position.y=0.04;carRoot.add(blobShadow)}

// car types: each has its own body, wheel layout and handling (top speed, pull, grip; off = drag on grass)
// track/wheel: wheel x and z positions, ws: wheel size, lift: body height
const CARS={rally:{name:'Rally',top:1,acc:1,grip:1,off:1,wx:0.84,wz:[1.33,-1.33],ws:0.88,lift:0},
  buggy:{name:'Buggy',top:0.93,acc:1.18,grip:1.08,off:0.3,wx:0.95,wz:[1.3,-1.25],ws:0.98,lift:0.08},
  // Truck: heavy, so it digs in on gravel, snow and grass (loose) and barely slows off the road, but slides more on tarmac
  truck:{name:'Truck',top:1.1,acc:0.88,grip:0.86,loose:1.28,off:0.15,wx:1.0,wz:[1.6,-1.5],ws:1.12,lift:0.3}};
let carType=CARS[store.get('car')]?store.get('car'):'rally', setCarType=()=>{}, activeBody=null;
const fronts=[],spins=[],pivots=[], brakeMat=new THREE.MeshStandardMaterial({color:0x5a0d0d,emissive:0xff2a1a,emissiveIntensity:0.2}), lampMat=new THREE.MeshBasicMaterial({color:0xfff4d6});
// night: one spotlight stands in for all six lamps (each light costs every pixel it touches); it casts shadows only on HIGH
const beam=new THREE.SpotLight(0xffefd2,220,170,0.62,0.65,1.15); beam.position.set(0,0.95,2.4); beam.target.position.set(0,-2.5,40); beam.visible=false; carRoot.add(beam,beam.target);
beam.shadow.mapSize.set(1024,1024); beam.shadow.camera.near=0.5; beam.shadow.camera.far=150; beam.shadow.bias=-0.0004; beam.shadow.normalBias=0.04;
// ULTRA: visible beams in the air from the two headlamp pairs, stronger in snowfall and fog
const shaftU={uAmt:{value:0}}, shafts=[];
if(RICH){const L=24,g=new THREE.CylinderGeometry(0.12,3.4,L,40,1,true).translate(0,-L/2,0).rotateX(-Math.PI/2),
  m=new THREE.ShaderMaterial({uniforms:shaftU,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:'varying vec3 vN,vV;varying float vT,vH;void main(){vT=position.z/24.;vH=position.y+.68;vec4 p=modelViewMatrix*vec4(position,1.);vN=normalMatrix*normal;vV=-p.xyz;gl_Position=projectionMatrix*p;}',
    fragmentShader:'uniform float uAmt;varying vec3 vN,vV;varying float vT,vH;void main(){float e=abs(dot(normalize(vN),normalize(vV)));gl_FragColor=vec4(vec3(1.,.86,.62)*uAmt*.2*pow(1.-vT,3.)*smoothstep(0.,1.1,vH)*smoothstep(0.,.03,vT)*smoothstep(0.,.75,e),1.);}'});
  for(const x of[-0.55,0.55]){const o=new THREE.Mesh(g,m);o.position.set(x,0.68,2.25);o.rotation.x=0.02;o.renderOrder=3;o.userData.noAO=true;carRoot.add(o);shafts.push(o)}
  // the contact-shading pass redraws the scene as solid shapes: keep the beams and the needle cards out of it
  const hide=gtao.overrideVisibility;gtao.overrideVisibility=function(){hide.call(this);const c=camera.position;scene.traverse(o=>{if(o.userData.noAO){o.visible=false;return}const b=o.userData.solo&&o.geometry.boundingSphere;if(b&&b.center.distanceTo(c)-b.radius>110)o.visible=false})}}   // and skip land too far off for shading that is a metre wide to show
// ULTRA: snow packs onto the tail, sills and arches as you drive on it (cake 0 to 1), in patches that grow
let cake=0; const cakeU={uCake:{value:0},uToCar:{value:new THREE.Matrix4()}};
function caked(m){if(!RICH)return m; m.customProgramCacheKey=()=>'caked';
  m.onBeforeCompile=s=>{Object.assign(s.uniforms,cakeU,{uSnowT:snowU.uSnowT});
    s.vertexShader='uniform mat4 uToCar;varying vec3 vCp,vCn;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nmat4 tc=uToCar*modelMatrix;vCp=(tc*vec4(position,1.)).xyz;vCn=mat3(tc)*normal;');
    s.fragmentShader='uniform sampler2D uSnowT;uniform float uCake;varying vec3 vCp,vCn;float cK;\n'+s.fragmentShader
    .replace('#include <color_fragment>',`#include <color_fragment>
      {vec3 n=normalize(vCn);float no=texture2D(uSnowT,(abs(n.x)>.6?vCp.zy:vCp.xy)*vec2(.55,.8)+.13).b*.65+texture2D(uSnowT,(abs(n.x)>.6?vCp.zy:vCp.xy)*1.7).b*.35;
      float low=smoothstep(1.02,.42,vCp.y), tail=smoothstep(-.35,-.8,n.z)*smoothstep(-1.6,-2.,vCp.z), sideM=smoothstep(.6,.9,abs(n.x))*smoothstep(.68,.3,vCp.y);
      diffuseColor.rgb*=vec3(.7,.56,.52)*(.75+.4*no);   // road film over the paint
      cK=smoothstep(.5,.6,no+max(tail*(low*.34+.02),sideM*.26)*(.35+.65*uCake)-(1.-uCake)*.12-.1-.6*smoothstep(.15,0.,uCake))*step(.02,max(tail,sideM));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.36,.4,.46)*(.6+.8*no),cK);diffuseColor.a=mix(diffuseColor.a,1.,cK);}`)
    .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.9,cK);')
    .replace('#include <clearcoat_normal_fragment_begin>','#include <clearcoat_normal_fragment_begin>')
    .replace('#include <lights_physical_fragment>','#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat*=1.-cK;\n#endif')};
  return m}
let trauma=0;   // 0..1 camera shake amount, added by crashes
let mud=0; const mudMat=new THREE.MeshStandardMaterial({color:0x6b5236,transparent:true,opacity:0,roughness:1,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
// side profile drawn with curves (length along x, height along y), extruded across the width with a rounded bevel, then turned to face +z.
// The bevel grows the outline by `bevel` all round, so outlines are drawn that much inside the finished size.
function extrudeShape(draw,width,bevel,segs=5){
  const s=new THREE.Shape(); draw(s);
  return new THREE.ExtrudeGeometry(s,{depth:width-bevel*2,bevelEnabled:true,bevelSize:bevel,bevelThickness:bevel,bevelSegments:segs,curveSegments:18,steps:1}).translate(0,0,-(width-bevel*2)/2).rotateY(-Math.PI/2);
}
function numberTexture(plate){   // plate: the white door panel; without it, just the number, for the white roof
  const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');
  if(plate){g.fillStyle='#f2eee6';g.beginPath();g.arc(128,128,122,0,Math.PI*2);g.fill()}   // 70s-style number disc
  g.fillStyle='#14161a';g.font='900 150px Archivo,system-ui,sans-serif';if('fontStretch' in g)g.fontStretch='semi-expanded';g.textAlign='center';g.textBaseline='middle';g.fillText('27',128,plate?138:134);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;
}
{
  const add=(geo,m,x=0,y=0,z=0,p=body)=>{const o=new THREE.Mesh(geo,m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;p.add(o);return o};
  const rbox=(w,h,d,r=0.05)=>new RoundedBoxGeometry(w,h,d,3,Math.min(r,w/2-0.001,h/2-0.001,d/2-0.001));
  const black=new THREE.MeshStandardMaterial({color:0x17181b,roughness:0.6}), white=new THREE.MeshPhysicalMaterial({color:0xf2eee6,roughness:0.3,clearcoat:1,clearcoatRoughness:0.08});
  const glass=new THREE.MeshPhysicalMaterial({color:0x0d1318,roughness:0.04,metalness:0.2,clearcoat:1,clearcoatRoughness:0.02,transparent:true,opacity:0.62});   // tinted, so the crew and cage show through
  const chrome=new THREE.MeshStandardMaterial({color:0xc4c8cc,metalness:1,roughness:0.22}), lamp=lampMat;
  const doorMat=new THREE.MeshStandardMaterial({map:numberTexture(true),transparent:true,roughness:0.4});
  // early-80s box-flared rally coupé, modelled on the Audi Quattro (no badges): about 4.4 m long; body 1.72 m wide, 1.9 m over the flares.
  // Built in layers that share one side profile language, so the parts read as one car:
  // a narrower core body with the wheel openings cut in, flat-topped box flares standing proud of it, and a glasshouse whose sides lean in.
  const V=(x,y,z)=>new THREE.Vector3(x,y,z);
  // flat-shaded polygon(s) from 3D points; each triangle is turned to face `out`
  const tri=(P,ids,mat,out)=>{const pos=[];for(let k=0;k<ids.length;k+=3){let a=P[ids[k]],b=P[ids[k+1]],c=P[ids[k+2]];
      if(new THREE.Vector3().subVectors(b,a).cross(new THREE.Vector3().subVectors(c,a)).dot(out)<0)[b,c]=[c,b];pos.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z)}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.computeVertexNormals();return add(g,mat)};
  const WR=0.42, WY=0.37;   // wheel-opening radius and wheel-centre height
  // core body: nose, bonnet, cowl, boot; wheel openings cut into the bottom edge
  add(extrudeShape(s=>{s.moveTo(-2.12,0.32);s.lineTo(-1.75,0.32);s.absarc(-1.33,WY,WR,Math.PI+0.1,-0.1,true);s.lineTo(0.91,0.32);s.absarc(1.33,WY,WR,Math.PI+0.1,-0.1,true);
    s.lineTo(2.12,0.32);s.lineTo(2.19,0.5);s.lineTo(2.19,0.76);s.lineTo(2.14,0.82);s.lineTo(0.98,0.875);s.lineTo(-1.7,0.95);s.lineTo(-2.1,0.94);s.lineTo(-2.18,0.88);s.lineTo(-2.18,0.4)},1.72,0.03,2),paint);
  // box flares: flat tops level with the bonnet edge, upright outer faces, sloped ends meeting the doors
  const flareF=extrudeShape(s=>{s.moveTo(0.64,0.34);s.lineTo(0.86,0.84);s.lineTo(2.13,0.84);s.lineTo(2.17,0.42);s.lineTo(2.1,0.34);s.lineTo(1.75,0.34);s.absarc(1.33,WY,WR,-0.06,Math.PI+0.06,false)},1.9,0.025,2);
  const flareR=extrudeShape(s=>{s.moveTo(-0.64,0.34);s.lineTo(-0.88,0.88);s.lineTo(-2.13,0.88);s.lineTo(-2.17,0.42);s.lineTo(-2.1,0.34);s.lineTo(-1.75,0.34);s.absarc(-1.33,WY,WR,Math.PI+0.06,-0.06,true)},1.9,0.025,2);
  add(flareF,paint); add(flareR,paint);
  for(const z of[1.33,-1.33])add(new THREE.BoxGeometry(1.5,0.42,0.86),black,0,0.62,z);   // dark wheel wells, so you can't see through the openings
  // glasshouse: upright screen, flat roof, long sloping rear window; the sides lean in from the window line to the roof
  const cabP=[[0.98,0.875],[0.2,1.34],[-0.82,1.36],[-1.7,0.95]], w=y=>0.8-(y-0.885)*0.42;
  const pt=(s,[z,y],e=0)=>V(s*(w(y)+e),y,z);
  const mats=[glass,white,glass];   // screen, roof (white, carries the number), rear window
  for(let i=0;i<3;i++){const a=cabP[i],b=cabP[i+1];tri([pt(-1,a),pt(1,a),pt(-1,b),pt(1,b)],[0,1,2,1,3,2],mats[i],V(0,1,0))}
  const sidePoly=(s,pts,mat,e)=>tri(pts.map(p=>pt(s,p,e)),THREE.ShapeUtils.triangulateShape(pts.map(([z,y])=>new THREE.Vector2(z,y)),[]).flat(),mat,V(s,0,0));
  for(const s of[-1,1]){
    sidePoly(s,cabP,glass,0);                                                                   // side glass
    sidePoly(s,[[0.98,0.875],[0.2,1.34],[0.1,1.34],[0.82,0.88]],paint,0.004);                  // A pillar
    sidePoly(s,[[0.2,1.34],[-0.82,1.36],[-0.85,1.3],[0.15,1.285]],paint,0.004);                // roof rail
    sidePoly(s,[[-0.82,1.36],[-1.7,0.95],[-1.28,0.93],[-0.92,1.3]],paint,0.004);                // broad C pillar
    sidePoly(s,[[-0.4,0.9],[-0.42,1.3],[-0.49,1.3],[-0.47,0.9]],black,0.006);                   // blacked-out B pillar
    sidePoly(s,[[0.86,0.88],[-1.3,0.93],[-1.3,0.955],[0.84,0.905]],black,0.006);                 // rubber window line
    add(rbox(0.06,0.12,1.3,0.02),black,s*0.875,0.38,0);                                         // sills between the flares
    add(new THREE.BoxGeometry(0.03,0.26,1.1),mudMat,s*0.878,0.5,0.1);                             // mud builds up here
    const door=new THREE.Mesh(new THREE.PlaneGeometry(0.46,0.46),doorMat); door.position.set(s*0.876,0.62,0.1); door.rotation.y=s*Math.PI/2; body.add(door);
    add(rbox(0.1,0.03,0.03,0.01),black,s*0.87,0.82,-0.42);                                       // door handle
    add(rbox(0.07,0.1,0.15,0.03),black,s*0.84,0.99,0.86);                                          // mirrors
    for(const x of[0.4,0.64])add(rbox(0.2,0.14,0.03,0.01),lamp,s*x,0.66,2.24);                   // twin rectangular headlamps each side
    add(rbox(0.13,0.14,0.03,0.01),new THREE.MeshBasicMaterial({color:0xffb04a}),s*0.84,0.66,2.235);   // corner indicators
    add(rbox(0.3,0.3,0.03,0.012),black,s*0.95,0.28,-1.88);                                       // mud flaps
  }
  add(rbox(1.84,0.22,0.03,0.01),black,0,0.66,2.225);                                              // full-width black grille panel
  for(const y of[0.62,0.7])add(rbox(0.5,0.012,0.02,0.004),chrome,0,y,2.243);                      // grille slats
  add(rbox(1.94,0.22,0.24,0.06),black,0,0.42,2.17);                                              // deep wraparound front bumper
  add(rbox(1.84,0.2,0.03,0.01),brakeMat,0,0.73,-2.225);                                           // full-width tail-light band
  for(const y of[0.7,0.76])add(rbox(1.84,0.008,0.02,0.003),black,0,y,-2.243);                    // its ribs
  add(rbox(1.94,0.22,0.22,0.06),black,0,0.42,-2.17);                                             // rear bumper
  add(rbox(1.5,0.04,0.12,0.015),black,0,0.97,-2.0);                                              // rubber boot-lid spoiler
  // rally kit: four-lamp pod on the bonnet nose for night stages, number on the roof
  add(rbox(1.3,0.2,0.16,0.04),black,0,0.92,1.86);
  for(const x of[-0.47,-0.16,0.16,0.47]){add(new THREE.CylinderGeometry(0.085,0.085,0.05,20).rotateX(Math.PI/2),lamp,x,0.92,1.95);add(new THREE.TorusGeometry(0.085,0.014,6,20),chrome,x,0.92,1.97)}
  const roofNum=new THREE.Mesh(new THREE.PlaneGeometry(0.7,0.7),new THREE.MeshStandardMaterial({map:numberTexture(false),transparent:true,roughness:0.4}));
  roofNum.rotation.set(-Math.PI/2,0,Math.PI); roofNum.position.set(0,1.372,-0.31); body.add(roofNum);   // reads upright from behind
  add(new THREE.TorusGeometry(0.05,0.013,6,14),new THREE.MeshStandardMaterial({color:0xff7a1a,roughness:0.5}),-0.62,0.32,2.3);   // tow hook
  add(new THREE.CylinderGeometry(0.055,0.055,0.22,12).rotateX(Math.PI/2),chrome,0.6,0.32,-2.27);   // exhaust
  // wheels: tyre with rounded shoulders; light rims with six spokes in front of a dark dish
  const rubber=new THREE.MeshStandardMaterial({color:0x1b1b1c,roughness:0.92}), rimMat=new THREE.MeshStandardMaterial({color:0xe9e5dc,metalness:0.35,roughness:0.32}), dishMat=new THREE.MeshStandardMaterial({color:0x2a2c30,metalness:0.4,roughness:0.5});
  // gravel tyre: chunky tread blocks in two staggered rows round the outside
  const tread=[];for(let k=0;k<48;k++)tread.push(new THREE.BoxGeometry(0.085,0.03,0.07).translate((k%2?1:-1)*0.05,0.41,0).rotateX(k/48*Math.PI*2));
  const tyre=mergeGeometries([new THREE.TorusGeometry(0.31,0.11,10,28).rotateY(Math.PI/2),new THREE.CylinderGeometry(0.41,0.41,0.22,28,1,true).rotateZ(Math.PI/2),...tread]);
  const rimParts=[new THREE.CylinderGeometry(0.055,0.055,0.22,12).rotateZ(Math.PI/2)];
  for(const sx of[-1,1]){rimParts.push(new THREE.TorusGeometry(0.25,0.026,8,28).rotateY(Math.PI/2).translate(sx*0.09,0,0));for(let k=0;k<6;k++)rimParts.push(new THREE.BoxGeometry(0.03,0.05,0.2).translate(0,0,0.13).rotateX(k*Math.PI/3).translate(sx*0.085,0,0))}
  const rim=mergeGeometries(rimParts), dish=new THREE.CylinderGeometry(0.25,0.25,0.15,24).rotateZ(Math.PI/2);
  for(const [x,z,f] of[[-0.84,1.33,1],[0.84,1.33,1],[-0.84,-1.33,0],[0.84,-1.33,0]]){
    const pivot=new THREE.Group(); pivot.position.set(x,0.37,z); carRoot.add(pivot);
    const spin=new THREE.Group(); spin.scale.setScalar(0.88); pivot.add(spin);   // 0.37 m radius: the body sits tall over the wheels, as on the real car
    for(const [g,m] of[[tyre,rubber],[rim,rimMat],[dish,dishMat]]){const w=new THREE.Mesh(g,m);w.castShadow=true;spin.add(w)}
    spins.push(spin); pivots.push(pivot); if(f)fronts.push(pivot);
  }
  // the body modelled in Blender (tools/build_car.py) replaces the code-built one once it loads; the code-built body stays if it can't.
  // Its materials are matched by name to the game's own, so the chosen paint colour and the brake lights keep working.
  const keep=new Set([doorMat,roofNum.material,mudMat]), amber=new THREE.MeshBasicMaterial({color:0xffb04a});
  const byName={Paint:paint,Glass:glass,Black:black,White:white,Chrome:chrome,Lamp:lamp,Indicator:amber,Brake:brakeMat,Red:new THREE.MeshStandardMaterial({color:0xb01810,roughness:0.6})};
  // buggy: an open tube frame in the paint colour over a black floor, engine out back
  const buggy=new THREE.Group(), truck=new THREE.Group(); carRoot.add(buggy,truck);
  const tube=(a,b,r=0.045,m=paint,p=buggy)=>{const A=V(...a),B=V(...b),d=B.clone().sub(A),o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,d.length(),8),m);o.position.copy(A).add(B).multiplyScalar(0.5);o.quaternion.setFromUnitVectors(V(0,1,0),d.normalize());o.castShadow=true;p.add(o)};
  add(rbox(1.3,0.1,3.0,0.04),black,0,0.42,0,buggy); add(rbox(1.2,0.26,0.9,0.1),paint,0,0.6,1.3,buggy); add(rbox(0.92,0.46,0.8,0.08),black,0,0.74,-1.15,buggy);
  add(rbox(0.5,0.62,0.5,0.1),black,0,0.76,-0.15,buggy); for(const x of[-0.68,0.68])add(rbox(0.2,0.26,1.6,0.06),paint,x,0.6,-0.1,buggy);
  for(const x of[-1,1]){tube([x*0.6,0.47,0.55],[x*0.5,1.38,0.2]);tube([x*0.6,0.47,-0.75],[x*0.5,1.38,-0.62]);tube([x*0.5,1.38,0.2],[x*0.5,1.38,-0.62]);tube([x*0.6,0.47,0.55],[x*0.55,0.62,1.7]);tube([x*0.6,0.47,-0.75],[x*0.45,0.95,-1.55])}
  tube([-0.5,1.38,0.2],[0.5,1.38,0.2]); tube([-0.5,1.38,-0.62],[0.5,1.38,-0.62]); tube([-0.5,1.38,0.2],[0.5,1.38,-0.62]); tube([-0.55,0.62,1.7],[0.55,0.62,1.7]);
  add(new THREE.CylinderGeometry(0.06,0.06,0.3,12).rotateX(Math.PI/2),chrome,0.3,0.8,-1.62,buggy);
  for(const x of[-0.3,0.3])add(new THREE.CylinderGeometry(0.09,0.09,0.06,16).rotateX(Math.PI/2),lamp,x,0.66,1.77,buggy);
  const bNum=new THREE.Mesh(new THREE.PlaneGeometry(0.55,0.55),doorMat);bNum.rotation.x=-Math.PI/2+0.25;bNum.position.set(0,0.74,1.3);buggy.add(bNum);
  // truck: a long desert racer, tall on big wheels: lower body, cab with glass band, open bed, roof light bar
  add(rbox(1.95,0.55,4.7,0.12),paint,0,0.95,0,truck); add(rbox(1.7,0.62,1.75,0.14),paint,0,1.5,0.1,truck); const tint=new THREE.MeshPhysicalMaterial({color:0x10161c,roughness:0.08,metalness:0.3,clearcoat:1,clearcoatRoughness:0.03}); add(rbox(1.74,0.36,1.45,0.06),tint,0,1.56,0.12,truck);   // windows: dark glass band all round the cab
  for(const x of[-1,1])for(const z of[1.6,-1.5])add(rbox(0.42,0.14,1.25,0.05),black,x*0.93,1.27,z,truck);   // black fender flares over the big wheels
  add(rbox(1.66,0.08,1.7,0.03),black,0,1.21,-1.45,truck); add(rbox(1.7,0.34,0.08,0.03),black,0,0.98,2.36,truck); add(rbox(2.0,0.14,0.2,0.05),chrome,0,0.7,2.38,truck);
  add(rbox(1.3,0.12,0.16,0.04),black,0,1.87,0.75,truck); for(const x of[-0.45,-0.15,0.15,0.45])add(new THREE.CylinderGeometry(0.07,0.07,0.05,16).rotateX(Math.PI/2),lamp,x,1.87,0.84,truck);
  for(const x of[-0.62,0.62])add(new THREE.CylinderGeometry(0.11,0.11,0.06,16).rotateX(Math.PI/2),lamp,x,1.05,2.4,truck);
  for(const x of[-1,1]){const n=new THREE.Mesh(new THREE.PlaneGeometry(0.62,0.62),doorMat);n.rotation.y=x*Math.PI/2;n.position.set(x*0.99,0.98,0.2);truck.add(n)}
  setCarType=t=>{carType=t;store.set('car',t);const C=CARS[t];body.visible=t==='rally';buggy.visible=t==='buggy';truck.visible=t==='truck';activeBody={rally:body,buggy,truck}[t];activeBody.position.y=C.lift;
    pivots.forEach((p,i)=>{p.position.set((i%2?1:-1)*C.wx,0.41*C.ws,C.wz[i<2?0:1]);p.children[0].scale.setScalar(C.ws)});blobShadow.scale.set(C.wx/0.84,1,(C.wz[0]-C.wz[1])/2.66)};
  for(const m of[paint,black,white,glass])caked(m);
  setCarType(carType);
  loadGlb('car').then(g=>{
    for(const o of [...body.children])if(!keep.has(o.material)){body.remove(o);o.geometry.dispose()}
    // ~130 parts become one mesh per material (about 10), so the car costs ~20 draw calls a frame with its shadow instead of ~260
    g.scene.updateMatrixWorld(true); const parts=new Map();
    g.scene.traverse(o=>{if(!o.isMesh)return;const m=byName[o.material.name]??black, geo=unpack(o).applyMatrix4(o.matrixWorld);
      for(const k of Object.keys(geo.attributes))if(k!=='position'&&k!=='normal')geo.deleteAttribute(k); if(!geo.attributes.normal)geo.computeVertexNormals();
      if(!parts.has(m))parts.set(m,[]); parts.get(m).push(geo)});
    for(const [m,list] of parts){const o=new THREE.Mesh(mergeGeometries(list),m);o.castShadow=o.receiveShadow=true;body.add(o)}
    carShadow();
  },e=>console.warn('car model not loaded, using the built-in one',e));
}
const car={x:0,z:0,y:0,h:0,vx:0,vz:0,yawV:0,steer:0,idx:0,d:0,surf:'gravel',vf:0,vr:0,pitch:0,throttle:0,hand:false};

// after the finish on a loop the car rolls on over the join, so the search wraps round; during the race it doesn't,
// or reversing over the start would count as passing every split
function locate(x,z,hint){const n=track.n, wrap=track.loop&&state==='done';let best=1e18,bi=hint;
  for(let o=-30;o<=30;o++){let i=hint+o; if(wrap)i=(i%n+n)%n; else if(i<0||i>n)continue;
    const dx=x-track.px[i],dz=z-track.pz[i],d=dx*dx+dz*dz;if(d<best){best=d;bi=i}}return bi}
function placeCar(i){
  const t=track; car.idx=i; car.x=t.px[i]; car.z=t.pz[i]; car.h=Math.atan2(t.tx[i],t.tz[i]); car.vx=car.vz=car.yawV=car.steer=car.vf=car.vr=car.vy=0; car.air=false;
  car.y=car.gy=ground(); car.pitch=car.roadPitch;
}
function ground(){
  const t=track, i=car.idx=locate(car.x,car.z,car.idx), j=Math.min(i+1,t.n);
  const dx=car.x-t.px[i], dz=car.z-t.pz[i];
  car.d=dx*t.tz[i]-dz*t.tx[i];
  const k0=Math.max(i-1,0), fwd=dx*t.tx[i]+dz*t.tz[i];   // measure against the real gap to the neighbouring sample, not an assumed 2 m
  const along=clamp(fwd/(Math.hypot(fwd>=0?t.px[j]-t.px[i]:t.px[i]-t.px[k0],fwd>=0?t.pz[j]-t.pz[i]:t.pz[i]-t.pz[k0])||STEP),-1,1), yRoad=along>=0?t.py[i]+(t.py[j]-t.py[i])*along:t.py[i]+(t.py[i]-t.py[Math.max(i-1,0)])*along;
  const ad=Math.abs(car.d), off=ad>W+1.6;   // the loose verge still counts as road; only the grass beyond is off road
  car.surf=off?'off':t.surf[i];
  car.roadPitch=Math.atan2(t.py[j]-t.py[Math.max(i-1,0)],STEP*2);
  // the verge slopes gently down from the road edge, so crossing it never makes a sudden step
  const edge=clamp((ad-W)/1.6,0,1), verge=yRoad+0.05-edge*edge*(3-2*edge)*0.4;
  if(ad<=W)return yRoad+0.05;
  const T=t.groundY?t.groundY(car.x,car.z):t.heightAt(car.x,car.z,yRoad,ad), hold=clamp((W+4.5-ad)/2.5,0,1);
  return T+(Math.max(verge,T)-T)*hold;   // ground height under the car (from the smooth road height, never the nearest sample, which would step)
}
const GRAV=24;
function land(hit){
  if(hit>4&&state==='race'){const k=Math.min(1,hit/14);trauma=Math.min(1,trauma+k*0.6);thump(k);rumble(k,200);
    for(let q=0;q<Math.min(40,hit*3);q++)puff(car.x+(Math.random()-0.5)*2,car.y+0.2,car.z+(Math.random()-0.5)*3,(Math.random()-0.5)*6,1+Math.random()*2,(Math.random()-0.5)*6,dustColour(),1+Math.random())}
  if(car.airT>0.35&&state==='race')say('AIR '+car.airT.toFixed(1)+'s',1.2,'#f4efe6');
  if(car.airT>0.4&&state==='race'){race.cp+=(car.airT*1500+Math.hypot(car.vx,car.vz)*car.airT*50)*race.mult;race.mult=Math.min(5,race.mult+1);race.ct=COMBO_T;race.kind='JUMP'}
}

// ---------- physics (fixed step) ----------
function step(dt,inp){
  const C=CARS[state==='plan'?'rally':carType], g=Math.min(1,SURF[car.surf].grip*C.grip*(car.surf==='tarmac'?1:C.loose||1)*(WEATHER[track.weather]?.grip[car.surf]??1)), top=SURF[car.surf].top*C.top,   // the computer lap (medals) always uses the rally car
    fx=Math.sin(car.h), fz=Math.cos(car.h), rx=fz, rz=-fx;
  car.steer+=(inp.steer-car.steer)*Math.min(1,11*dt);
  let vf=car.vx*fx+car.vz*fz, vr=car.vx*rx+car.vz*rz;
  if(car.air){ car.yawV*=1-0.8*dt; car.yawV+=car.steer*0.6*dt; }   // no tyre grip in the air, just a little air control
  else{
  const maxV=52*top;
  if(inp.throttle>0) vf+=inp.throttle*29*C.acc*(0.45+0.55*g)*Math.max(0,1-vf/maxV)*dt;
  if(inp.brake>0){ if(vf>0.5) vf-=inp.brake*30*(0.4+0.6*g)*dt; else vf=Math.max(-12,vf-inp.brake*12*dt); }
  if(!inp.throttle&&!inp.brake) vf-=Math.sign(vf)*Math.min(Math.abs(vf),2*dt);
  vf-=vf*(0.1+(car.surf==='off'?0.04*C.off:0)+(car.puddle?1.2:0))*dt;
  vf-=car.roadPitch*9*dt;                                 // hills slow you uphill, speed you up downhill
  vf=Math.min(vf,160/3.6);   // speed limit: 160 km/h for every car, even downhill (George: faster made the stages too hard)
  if(inp.hand) vf-=Math.sign(vf)*Math.min(Math.abs(vf),8*dt);
  vr-=vr*Math.min(1,(inp.hand?1.0:7*g+1.6)*dt);             // tyres kill sideways slide; less grip = longer drifts
  // steering: more lock at low speed so hairpins are drivable, and the car answers the wheel quicker
  const auth=Math.min(1,Math.abs(vf)/4)/(1+Math.abs(vf)*0.02);
  let yaw=car.steer*(2.7+1.2*clamp(1-Math.abs(vf)/20,0,1))*auth*(vf<0?-1:1); if(inp.hand)yaw*=1.6;
  car.yawV+=(yaw-car.yawV)*Math.min(1,(5+7*g)*dt);
  if(inp.hold&&Math.abs(vf)<1){vf=0;vr*=0.9}   // after the finish: come to rest and stay there, never roll back
  }
  car.vf=vf; car.vr=vr; car.throttle=inp.throttle; car.hand=inp.hand; car.brake=inp.brake;
  car.vx=fx*vf+rx*vr; car.vz=fz*vf+rz*vr;
  car.h+=car.yawV*dt; car.x+=car.vx*dt; car.z+=car.vz*dt;
  collide();
  const gy=ground();
  // vertical: follow the ground, but leave it when it falls away faster than gravity can follow (crests, ledges)
  if(car.air){
    car.vy-=GRAV*dt; car.y+=car.vy*dt; car.airT+=dt;
    car.pitch+=(clamp(Math.atan2(car.vy,Math.max(8,Math.abs(vf)))*0.7,-0.5,0.4)-car.pitch)*Math.min(1,2.5*dt);
    if(car.y<=gy){const hit=-car.vy;car.y=gy;car.vy=0;car.air=false;land(hit)}
  } else {
    // on the ground, vertical speed is how fast the ground under the car is rising (the road edge is smooth, so no steps),
    // and the car only takes off when the ground falls away clearly (a real ledge or kicker), not on small bumps or off road
    // vy follows the ground smoothly: the height lookup can step a few centimetres on tight bends, and an unsmoothed step looked like a ramp
    const vg=(gy-car.gy)/dt;
    if(car.surf!=='off'&&vf>8&&gy<car.gy+car.vy*dt-0.04){car.air=true;car.airT=0;car.y+=car.vy*dt;car.vy-=GRAV*dt}   // ground falls away clearly: take off
    else{car.vy+=(clamp(vg,-30,12)-car.vy)*Math.min(1,20*dt);car.y=gy;car.pitch+=(car.roadPitch-car.pitch)*Math.min(1,12*dt)}
  }
  car.gy=gy;
  car.puddle=!car.air&&puddles.some(p=>Math.abs(p.i-car.idx)<4&&Math.hypot(car.x-p.x,car.z-p.z)<p.r);
  const lim=W+22;                                         // soft wall so you can't leave the stage
  if(Math.abs(car.d)>lim){
    const t=track,i=car.idx,s=Math.sign(car.d),Rx=t.tz[i],Rz=-t.tx[i],push=car.d-s*lim;
    car.x-=Rx*push; car.z-=Rz*push; const vn=car.vx*Rx+car.vz*Rz;
    if(vn*s>0){car.vx-=Rx*vn*1.3;car.vz-=Rz*vn*1.3;} car.vx*=0.97; car.vz*=0.97;
  }
}
function collide(){
  const cx=Math.floor(car.x/10), cz=Math.floor(car.z/10);
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
    const list=obstacles.get((cx+a)+','+(cz+b)); if(!list)continue;
    for(const o of list){
      const dx=car.x-o.x, dz=car.z-o.z, d=Math.hypot(dx,dz), min=o.r+1.1;
      if(d>=min||d<1e-4||(o.y!==undefined&&Math.abs(car.y-o.y)>2.5))continue;   // bridge rails only stop a car at their own height
      const nx=dx/d, nz=dz/d; car.x=o.x+nx*min; car.z=o.z+nz*min;
      const vn=car.vx*nx+car.vz*nz;
      if(vn<0){ car.vx-=nx*vn*1.4; car.vz-=nz*vn*1.4; car.vx*=0.55; car.vz*=0.55; car.yawV+=(Math.random()-0.5)*Math.min(-vn,20)*0.2;
        if(-vn>3&&state==='race'){const k=Math.min(1,-vn/18);trauma=Math.min(1,trauma+k);thump(k);rumble(k,250);if(-vn>5){loseCombo();say('CRASH',1)}} }
    }
  }
}

// ---------- racing line ----------
// The line is the smoothest path that stays on the road: wide before a bend, clipping the inside, wide again on the way out, so the car
// keeps the most speed. A chain of points across the road is relaxed towards least bending, coarse to fine. right(i)/left(i): how far
// the drawn road reaches each side (pulled in on the inside of tight bends). Same stage, same line.
function lineOffsets(tr,right,left){
  const {n,px,pz,tx,tz,loop}=tr, N=n+1, B=W-1.1, I=i=>loop?(i%n+n)%n:clamp(i,0,n), o=new Float32Array(N), lo=new Float32Array(N), hi=new Float32Array(N);
  for(let i=0;i<N;i++){lo[i]=-Math.max(0,Math.min(B,right(i)-1));hi[i]=Math.max(0,Math.min(B,left(i)-1))}   // the car's centre stays a car's width in from the edge
  for(const [s,it] of[[16,30],[8,30],[4,40],[2,60],[1,120]])for(let r=0;r<it;r++)for(let i=loop?0:5;i<(loop?n:n-4);i++){
    const a=I(i-s),b=I(i+s),c=I(i-2*s),d=I(i+2*s);
    const X=(4*(px[a]+tz[a]*o[a]+px[b]+tz[b]*o[b])-px[c]-tz[c]*o[c]-px[d]-tz[d]*o[d])/6, Z=(4*(pz[a]-tx[a]*o[a]+pz[b]-tx[b]*o[b])-pz[c]+tx[c]*o[c]-pz[d]+tx[d]*o[d])/6;
    o[i]=clamp((X-px[i])*tz[i]-(Z-pz[i])*tx[i],lo[i],hi[i])}   // where this point bends least given its neighbours, slid across the road
  if(loop)o[n]=o[0];
  return o;
}
// The speed: a computer driver laps the stage with the game's own physics (the same step, 120 times a second), steering at a point on the
// line ahead and braking for the bends it sees coming. How hard it dares to corner is tuned lap by lap: the fastest lap that never leaves
// the road wins. That lap sets the medal times, and what the driver did there colours the line: green flat out, amber lift, red brake.
function planLine(tr){
  const {n,px,pz,tx,tz,py,surf}=tr, N=n+1, o=tr.lineO, I=i=>tr.loop?(i%n+n)%n:clamp(i,0,n), H=1/120;
  const x=new Float32Array(N), z=new Float32Array(N), ds=new Float32Array(N), k=new Float32Array(N);
  for(let i=0;i<N;i++){x[i]=px[i]+tz[i]*o[i]; z[i]=pz[i]-tx[i]*o[i]}
  for(let i=0;i<N;i++){const a=I(i-3),b=I(i+3), ax=x[i]-x[a],az=z[i]-z[a],bx=x[b]-x[i],bz=z[b]-z[i];   // bend of the line: the circle through three points
    k[i]=2*Math.abs(ax*bz-az*bx)/Math.max(Math.hypot(ax,az)*Math.hypot(bx,bz)*Math.hypot(x[b]-x[a],z[b]-z[a]),1e-6); ds[i]=Math.hypot(x[I(i+1)]-x[i],z[I(i+1)]-z[i])}
  // planned speed: what each bend allows for a cornering grip A (scaled by the surface), then braking in time for the bends ahead
  const wg=WEATHER[tr.weather]?.grip||{}, G=i=>SURF[surf[i]].grip*(wg[surf[i]]??1);   // rain: less grip, so slower bends
  const plan=A=>{const v=new Float32Array(N);
    for(let i=0;i<N;i++)v[i]=Math.min(70,Math.sqrt(A*(7*G(i)+1.6)/5.1/Math.max(k[i],1e-4)));
    for(let i=n-1;i>=0;i--)v[i]=Math.min(v[i],Math.sqrt(v[i+1]**2+2*24*(0.4+0.6*G(i))*ds[i]));
    return v};
  const drive=v=>{const sp=Math.hypot(car.vx,car.vz), f=Math.abs(car.vf), j=I(car.idx+Math.round(clamp(10+sp*0.7,10,40)/STEP));   // looking far enough ahead keeps it from weaving
    const dx=x[j]-car.x, dz=z[j]-car.z, a=Math.atan2(dx,dz)-(sp>3?Math.atan2(car.vx,car.vz):car.h);   // aim the direction of travel, not the nose
    const w=2*sp*Math.sin(a)/Math.max(Math.hypot(dx,dz),1), most=(2.7+1.2*clamp(1-f/20,0,1))*Math.min(1,f/4)/(1+f*0.02), e=v[I(car.idx+1)]-car.vf;   // turn rate wanted, and the most the steering gives (as in step)
    return {steer:clamp(w/Math.max(most,0.05),-1,1),throttle:e>0?1:clamp(1+e/2,0,1),brake:e<-2?clamp(-e/2-1,0,1):0,hand:false}};
  const lap=v=>{placeCar(tr.start); let t=0; const most=20+(tr.finish-tr.start)*STEP/5;
    while(car.idx<tr.finish){const inp=drive(v); step(H,inp); t+=H;
      if(car.surf==='off'||t>most)return Infinity;}   // left the road (or got stuck): not a lap that counts
    return t};
  // the trees are left out: they change with the graphics setting, and the medal times must not
  const keep={...car}, was=state, obs=obstacles; state='plan'; obstacles=new Map(); let best={t:Infinity,A:12};
  try{
    const run=A=>{const v=plan(A),t=lap(v);if(t<best.t)best={t,A,v}};
    for(const A of[8,11,15,20,26,34,44,58,75])run(A);
    for(let q=0.12;q>0.02;q/=2){const A=best.A;run(A*(1-q));run(A*(1+q))}   // home in on the best
  }finally{Object.assign(car,keep);state=was;obstacles=obs}
  if(best.t<Infinity){const r=f=>Math.ceil(best.t*f*10)/10; tr.medals=[['GOLD',r(1.1)],['SILVER',r(1.22)],['BRONZE',r(1.38)]]}
  tr.line={x,z,t:best.t,A:best.A};
}

// ---------- dust ----------
function puffTexture(){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d'),gr=g.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'#fff');gr.addColorStop(0.5,'#ffffff88');gr.addColorStop(1,'#fff0');g.fillStyle=gr;g.fillRect(0,0,64,64);
  if(RICH){g.clearRect(0,0,64,64);const rn=rngFrom('puff');for(let i=0;i<150;i++){const a=rn()*6.3,d=Math.pow(rn(),0.7)*24,x=32+Math.cos(a)*d,y=32+Math.sin(a)*d,R=2+rn()*(9-d*0.25),q=g.createRadialGradient(x,y,0,x,y,R),k=(0.3*(1-d/27)).toFixed(3);q.addColorStop(0,`rgba(255,255,255,${k})`);q.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=q;g.fillRect(0,0,64,64)}}   // ULTRA: a ragged cloud, not a round ball
  return new THREE.CanvasTexture(c)}
const DUST=RICH?1800:500, dPos=new Float32Array(DUST*3).fill(-9999), dCol=new Float32Array(DUST*3), dVel=new Float32Array(DUST*3), dLife=new Float32Array(DUST), dMax=new Float32Array(DUST), dL=new Float32Array(DUST), dS=new Float32Array(DUST).fill(1);
const dGeo=new THREE.BufferGeometry(); dGeo.setAttribute('position',new THREE.BufferAttribute(dPos,3)); dGeo.setAttribute('color',new THREE.BufferAttribute(dCol,3)); dGeo.setAttribute('aL',new THREE.BufferAttribute(dL,1));
dGeo.setAttribute('aS',new THREE.BufferAttribute(dS,1));
const dustMat=new THREE.PointsMaterial({size:RICH?1.1:1.5,map:puffTexture(),vertexColors:true,transparent:true,opacity:0.6,depthWrite:false});
// each puff billows out and fades as it ages (aL = life left, 1 to 0), instead of staying one size and vanishing
dustMat.onBeforeCompile=s=>{s.vertexShader='attribute float aL,aS;varying float vL;\n'+s.vertexShader.replace('gl_PointSize = size;','vL=aS<.5?min(1.6,aL*3.):aL;gl_PointSize=aS<.5?size*aS:size*(0.7+(1.-aL)*2.8);');   // aS under a half: a small solid chunk instead of a puff
  s.fragmentShader='varying float vL;\n'+s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=vL;')};
const dust=new THREE.Points(dGeo,dustMat); dust.frustumCulled=false; scene.add(dust);
let dNext=0, dAcc=0, sAcc=0, wAcc=0, puddles=[]; const tmpC=new THREE.Color(), WATER=new THREE.Color(0xcfe2ee);
const dustColour=()=>tmpC.set(car.surf==='off'?track.biome.ground:SURF[car.surf].dust);
function puff(x,y,z,vx,vy,vz,col,life){
  const k=dNext, v=0.85+Math.random()*0.3; dNext=(dNext+1)%DUST;
  dPos[k*3]=x; dPos[k*3+1]=y; dPos[k*3+2]=z; dVel[k*3]=vx; dVel[k*3+1]=vy; dVel[k*3+2]=vz;
  dS[k]=RICH&&col.b>0.8&&Math.random()<0.78?0.03+Math.random()*Math.random()*0.1:1; if(dS[k]<1){dVel[k*3]*=1.5;dVel[k*3+1]=vy*1.4+Math.random()*1.5;dVel[k*3+2]*=1.5}
  dLife[k]=dMax[k]=life; dCol[k*3]=col.r*v; dCol[k*3+1]=col.g*v; dCol[k*3+2]=col.b*v;
}
function updateDust(dt){
  const slip=Math.abs(car.vr), spd=Math.abs(car.vf), loose=car.surf!=='tarmac', fx=Math.sin(car.h),fz=Math.cos(car.h);
  const wet=track.weather==='rain'&&car.surf!=='off', rate=car.air?0:(loose?slip*9+car.throttle*spd*1.4:Math.max(0,slip-4)*10)*(wet?0.3:1);
  dAcc+=rate*dt*(RICH&&car.surf==='snow'?4:1); const col=dustColour();
  while(dAcc>=1){dAcc--; const side=Math.random()<0.5?-0.95:0.95;
    puff(car.x+fz*side-fx*1.5,car.y+0.3,car.z-fx*side-fz*1.5,car.vx*0.25+(Math.random()-0.5)*3,1+Math.random()*2,car.vz*0.25+(Math.random()-0.5)*3,col,0.8+Math.random()*0.9)}
  // water splash in puddles: fast sideways spray from all four wheels
  sAcc+=car.puddle&&spd>4?spd*6*dt:0;
  while(sAcc>=1){sAcc--; const side=Math.random()<0.5?-1:1, along=Math.random()<0.5?1.3:-1.3;
    puff(car.x+fz*side-fx*along*-1,car.y+0.3,car.z-fx*side+fz*along,fz*side*(3+Math.random()*4)+car.vx*0.3,2.5+Math.random()*3,-fx*side*(3+Math.random()*4)+car.vz*0.3,WATER,0.5+Math.random()*0.4)}
  // rain: the wet road throws a fine spray off the back wheels
  wAcc+=wet&&!car.air&&spd>8?spd*2.2*dt:0;
  while(wAcc>=1){wAcc--; const side=Math.random()<0.5?-0.9:0.9;
    puff(car.x+fz*side-fx*1.6,car.y+0.25,car.z-fx*side-fz*1.6,car.vx*0.3+(Math.random()-0.5)*2,0.6+Math.random()*1.4,car.vz*0.3+(Math.random()-0.5)*2,WATER,0.4+Math.random()*0.35)}
  mud=clamp(mud+((loose&&spd>5&&!car.air?0.012:0)+(car.puddle&&spd>4?0.35:0))*dt,0,1);
  if(RICH){cake=clamp(cake+(car.surf==='snow'||(car.surf==='off'&&track.biome.name==='Alpine')?(spd>5&&!car.air?0.045:0):-0.01)*dt,0,1);cakeU.uCake.value=cake;mudMat.color.set(track.biome.name==='Alpine'?0xdfe6ee:0x6b5236)}
  mudMat.opacity=mud*0.85;
  for(let k=0;k<DUST;k++){ if(dLife[k]<=0)continue; dLife[k]-=dt;
    if(dLife[k]<=0){dPos[k*3+1]=-9999;dL[k]=0;continue} dL[k]=dLife[k]/dMax[k];
    for(let a=0;a<3;a++){dPos[k*3+a]+=dVel[k*3+a]*dt; dVel[k*3+a]*=1-1.8*dt}
    dVel[k*3+1]-=4*dt;   // a little gravity so spray arcs down
  }
  dGeo.attributes.position.needsUpdate=true; dGeo.attributes.color.needsUpdate=true; dGeo.attributes.aL.needsUpdate=true; dGeo.attributes.aS.needsUpdate=true;
}

// ---------- skid marks (ring buffer of dark quads under the rear wheels) ----------
const skidMat=new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.26,depthWrite:false});
// per-mark strength rides in the instance colour's red channel and scales the alpha: faint rolling tracks, dark slides
skidMat.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>','diffuseColor.a*=vColor.r;')};
// ULTRA: tracks in snow (green channel) read as pressed in: the wall facing the sun is light, the other dark
if(RICH)skidMat.onBeforeCompile=sh=>{sh.uniforms.uSunW=snowU.uSunW;sh.uniforms.uDay=snowU.uDay;
  sh.vertexShader='uniform vec3 uSunW;varying float vAc,vSl;\n'+sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvAc=position.x/.17;vSl=dot(normalize((instanceMatrix*vec4(1.,0.,0.,0.)).xyz),uSunW);');
  sh.fragmentShader='uniform float uDay;varying float vAc,vSl;\n'+sh.fragmentShader.replace('#include <color_fragment>',`float loose=step(.5,vColor.g), wall=smoothstep(.35,.75,abs(vAc))*smoothstep(1.,.85,abs(vAc)), li=-sign(vAc)*vSl*uDay;
    float tr=smoothstep(1.,.7,abs(vAc)); diffuseColor.rgb=mix(vec3(0.),vec3(.05,.08,.16),loose);
    diffuseColor.a=mix(diffuseColor.a*vColor.r,vColor.r*(tr*.6+wall*max(-li,0.)*.25),loose);`)};
const SKIDS=2400, skidMesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34,1).rotateX(-Math.PI/2),skidMat,SKIDS), skidK=new THREE.Color();
for(let i=0;i<SKIDS;i++)skidMesh.setColorAt(i,skidK.setRGB(1,1,1));
skidMesh.frustumCulled=false; scene.add(skidMesh); let skidNext=0, skidDist=0;
const sk=new THREE.Object3D();
let skidAll=true;   // everything changed: send the whole buffer
function clearSkids(){skidAll=true;sk.position.set(0,-9999,0);sk.updateMatrix();for(let i=0;i<SKIDS;i++)skidMesh.setMatrixAt(i,sk.matrix);skidMesh.instanceMatrix.needsUpdate=true}
function updateSkids(dt){
  const sliding=Math.abs(car.vr)>2.5||(car.hand&&Math.abs(car.vf)>3);
  const rolling=(car.surf==='gravel'||car.surf==='snow')&&Math.hypot(car.vx,car.vz)>2;
  if(!(sliding||rolling)||car.surf==='off'||car.air){skidDist=0;return}
  skidDist+=Math.hypot(car.vx,car.vz)*dt;
  if(skidDist<0.7)return;
  // each mark is stretched back over the distance since the last one, so the trail never breaks into dashes
  const len=Math.min(skidDist,4), fx=Math.sin(car.h),fz=Math.cos(car.h), sp=Math.hypot(car.vx,car.vz)||1, bx=car.vx/sp*len/2, bz=car.vz/sp*len/2; skidDist=0;
  for(const s of[-0.95,0.95]){
    sk.position.set(car.x+fz*s-fx*1.35-bx,car.y+0.04,car.z-fx*s-fz*1.35-bz);
    sk.rotation.set(-car.pitch,Math.atan2(car.vx,car.vz),0,'YXZ'); sk.scale.set(RICH&&car.surf==='snow'?1.35:1,1,len); sk.updateMatrix();   // tilt with the slope so marks don't sink into hills
    skidMesh.setMatrixAt(skidNext,sk.matrix); skidMesh.setColorAt(skidNext,skidK.setRGB(sliding?1:0.6,car.surf==='snow'?1:0,0)); if(!skidAll){skidMesh.instanceMatrix.addUpdateRange(skidNext*16,16);skidMesh.instanceColor.addUpdateRange(skidNext*3,3)} skidNext=(skidNext+1)%SKIDS;
  }
  skidMesh.instanceMatrix.needsUpdate=true; skidMesh.instanceColor.needsUpdate=true;
}

// ---------- engine sound ----------
// engine as an audio worklet (code that runs inside the browser's audio thread, sample by sample): each of the five cylinders fires
// its own pressure pulse every two turns of the crank, a little stronger or weaker each time, and the pulses ring through a simulated
// exhaust pipe and silencer (delay lines that echo back into themselves). No two cycles are identical, so it doesn't sound synthetic
const ENGINE_WORKLET=`class Engine extends AudioWorkletProcessor{
  static get parameterDescriptors(){return[{name:'rpm',defaultValue:900,minValue:300,maxValue:9000},{name:'load',defaultValue:0,minValue:0,maxValue:1}]}
  constructor(){super();this.th=0;this.amp=[1,0.88,1.07,0.93,1.03];this.jit=[1,1,1,1,1];this.last=[0,0,0,0,0];this.seed=12345;
    this.L1=Math.round(sampleRate*0.0093);this.L2=Math.round(sampleRate*0.0021);this.d1=new Float32Array(2048);this.d2=new Float32Array(512);this.i1=0;this.i2=0;
    this.lp1=0;this.lp2=0;this.hp=0;this.hx=0;this.mf=0;this.dr=0}
  rnd(){this.seed=(this.seed*16807)%2147483647;return this.seed/1073741823.5-1}
  process(_,outs,P){const o=outs[0][0],R=P.rpm,Ld=P.load;
    for(let k=0;k<o.length;k++){this.dr+=(this.rnd()-this.dr)*0.0004;   // slow random drift: real revs never hold perfectly steady
      const rpm=R.length>1?R[k]:R[0],load=Ld.length>1?Ld[k]:Ld[0],w=rpm/60*2*Math.PI*(1+0.012*this.dr);
      this.th+=w/sampleRate;if(this.th>=4*Math.PI)this.th-=4*Math.PI;
      let x=0;
      for(let c=0;c<5;c++){let a=this.th-c*0.8*Math.PI;if(a<0)a+=4*Math.PI;
        if(a<this.last[c])this.jit[c]=1+this.rnd()*0.15;this.last[c]=a;
        const t=a/w;if(t<0.02){const e=Math.exp(-t/0.0048);x+=e*this.amp[c]*this.jit[c]*(0.55+0.45*load)*(1+this.rnd()*(0.25+0.3*load))}}
      const r1=this.d1[(this.i1-this.L1+2048)%2048];this.lp1+=0.4*(r1-this.lp1);const y1=x-0.4*this.lp1;this.d1[this.i1]=y1;this.i1=(this.i1+1)%2048;
      const r2=this.d2[(this.i2-this.L2+512)%512];this.lp2+=0.55*(r2-this.lp2);const y2=y1+0.22*this.lp2;this.d2[this.i2]=y2;this.i2=(this.i2+1)%512;
      this.mf+=(0.12+0.25*load)*(y2-this.mf);
      const h=this.mf-this.hx+0.996*this.hp;this.hx=this.mf;this.hp=h;o[k]=h*1.3}
    return true}}
registerProcessor('engine',Engine)`;
let audio=null, muted=store.get('muted')==='1';
function ensureAudio(){
  if(audio){audio.ctx.resume();return}
  try{
    const ctx=new AudioContext(), out=ctx.createDynamicsCompressor(), vol=ctx.createGain(); vol.gain.value=0.38; out.connect(vol); vol.connect(ctx.destination);   // quieter by default
    // engine, modelled on an inline five: one oscillator per engine cycle (two turns of the crank) whose harmonics peak at the five
    // firing pulses (every 5th), with weaker neighbours from small cylinder-to-cylinder differences. That uneven pulse train is what
    // makes a real engine warble and growl instead of buzz like a plain synth wave
    const N=60, re=new Float32Array(N+1), im=new Float32Array(N+1), rr=rngFrom('engine');
    for(let h=1;h<=N;h++){const m=h%5===0?1:h%5===1||h%5===4?0.35:0.15; im[h]=m*(0.6+0.4*rr())/Math.pow(h/5,0.9); re[h]=im[h]*(rr()-0.5)}
    const eng=ctx.createOscillator(); eng.setPeriodicWave(ctx.createPeriodicWave(re,im)); eng.start();
    const lfo=ctx.createOscillator(), lfoG=ctx.createGain(); lfo.frequency.value=5.3; lfoG.gain.value=14; lfo.connect(lfoG); lfoG.connect(eng.detune); lfo.start();   // revs never sit perfectly still
    // exhaust: rumbling noise pulsed at the firing rate
    const exN=ctx.createBufferSource(), exF=ctx.createBiquadFilter(), exG=ctx.createGain(), pulse=ctx.createOscillator(), pulseG=ctx.createGain();
    exF.type='lowpass'; exF.frequency.value=700; exG.gain.value=0; pulse.type='sawtooth'; pulseG.gain.value=0.45; pulse.connect(pulseG); pulseG.connect(exG.gain); pulse.start();
    const shaper=ctx.createWaveShaper(), curve=new Float32Array(256); for(let i=0;i<256;i++){const x=i/128-1;curve[i]=Math.tanh(x*2.5)} shaper.curve=curve;
    const f=ctx.createBiquadFilter(), gain=ctx.createGain(); f.type='lowpass'; gain.gain.value=0;
    eng.connect(shaper); shaper.connect(f); exF.connect(exG); exG.connect(f); f.connect(gain); gain.connect(out);
    // tyres: looped noise through a band-pass filter, louder the more the car slides
    const noise=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate), d=noise.getChannelData(0); for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
    const ns=ctx.createBufferSource(); ns.buffer=noise; ns.loop=true; const nf=ctx.createBiquadFilter(), ng=ctx.createGain(); nf.type='bandpass'; nf.Q.value=0.8; ng.gain.value=0;
    ns.connect(nf); nf.connect(ng); ng.connect(out); ns.start();
    // weather: rain hiss or snowstorm wind from the same noise
    const rs=ctx.createBufferSource(); rs.buffer=noise; rs.loop=true; rs.playbackRate.value=0.83; const wf=ctx.createBiquadFilter(), wg=ctx.createGain(); wg.gain.value=0;
    rs.connect(wf); wf.connect(wg); wg.connect(out); rs.start();
    exN.buffer=noise; exN.loop=true; exN.connect(exF); exN.start();
    audio={ctx,out,eng,pulse,f,gain,nf,ng,noise,wf,wg};
    // swap in the worklet engine once it loads; the simpler engine above stays as the fallback if it can't
    ctx.audioWorklet?.addModule(URL.createObjectURL(new Blob([ENGINE_WORKLET],{type:'text/javascript'}))).then(()=>{
      const w=new AudioWorkletNode(ctx,'engine',{outputChannelCount:[1]}), bass=ctx.createBiquadFilter(); bass.type='lowshelf'; bass.frequency.value=160; bass.gain.value=8;
      w.connect(bass); bass.connect(f); eng.disconnect(); exG.disconnect(); audio.wk=w}).catch(()=>{});   // a bass lift, and no distortion stage: the simulated engine is rough enough on its own
  }catch{}
}
function beep(hz,len=0.15){ if(!audio||muted)return; const t=audio.ctx.currentTime,o=audio.ctx.createOscillator(),g=audio.ctx.createGain(); o.type='square'; o.frequency.value=hz; g.gain.setValueAtTime(0.06,t); g.gain.exponentialRampToValueAtTime(0.0001,t+len); o.connect(g); g.connect(audio.out); o.start(t); o.stop(t+len) }
function thump(k){ if(!audio||muted)return; const t=audio.ctx.currentTime,s=audio.ctx.createBufferSource(),f=audio.ctx.createBiquadFilter(),g=audio.ctx.createGain(); s.buffer=audio.noise; f.type='lowpass'; f.frequency.value=260; g.gain.setValueAtTime(0.5*k,t); g.gain.exponentialRampToValueAtTime(0.0001,t+0.35); s.connect(f); f.connect(g); g.connect(audio.out); s.start(t); s.stop(t+0.4) }
function thunder(k){ if(!audio||muted)return; const t=audio.ctx.currentTime,s=audio.ctx.createBufferSource(),f=audio.ctx.createBiquadFilter(),g=audio.ctx.createGain(); s.buffer=audio.noise; s.loop=true; s.playbackRate.value=0.5; f.type='lowpass'; f.frequency.value=160;
  g.gain.setValueAtTime(0.0001,t); g.gain.linearRampToValueAtTime(0.7*k,t+0.08); g.gain.exponentialRampToValueAtTime(0.2*k,t+0.9); g.gain.linearRampToValueAtTime(0.45*k,t+1.25); g.gain.exponentialRampToValueAtTime(0.0001,t+3.4);   // a crack, then a second roll
  s.connect(f); f.connect(g); g.connect(audio.out); s.start(t); s.stop(t+3.5) }
function rumble(k,ms){ try{navigator.getGamepads?.()[0]?.vibrationActuator?.playEffect('dual-rumble',{duration:ms,strongMagnitude:k,weakMagnitude:k*0.6})}catch{} }
const GEARS=[0,11,20,29,38,47,60];
function updateAudio(){
  if(!audio)return;
  const s=Math.abs(car.vf); let g=1; while(g<GEARS.length-1&&s>GEARS[g])g++;
  const frac=clamp((s-GEARS[g-1])/(GEARS[g]-GEARS[g-1]),0,1), t=audio.ctx.currentTime;
  // revs: idle at 900, first gear pulls from low down, later gears drop to about 3000 after each change; the note is one engine cycle (rpm/120)
  const rpm=s<1&&car.throttle<0.1?900:(g===1?1100+frac*5900:3000+frac*4000)+car.throttle*250;
  if(audio.wk){const P=audio.wk.parameters;P.get('rpm').setTargetAtTime(rpm,t,0.05);P.get('load').setTargetAtTime(car.throttle,t,0.05)}
  audio.eng.frequency.setTargetAtTime(rpm/120,t,0.05); audio.pulse.frequency.setTargetAtTime(rpm/24,t,0.05);
  audio.f.frequency.setTargetAtTime(300+car.throttle*1900+rpm*0.12,t,0.06);   // muffled off the throttle, opens up under load
  const on=(state==='race'||state==='count')&&!muted;
  audio.gain.gain.setTargetAtTime(on?0.03+car.throttle*0.036:0,t,0.08);
  const slip=Math.abs(car.vr)+(car.hand&&s>3?4:0), loose=car.surf!=='tarmac';
  audio.nf.frequency.setTargetAtTime(loose?700:1700,t,0.1);
  const wx=track?.weather, wt=wx==='storm'?'bandpass':'highpass'; if(audio.wf.type!==wt){audio.wf.type=wt;audio.wf.frequency.value=wx==='storm'?420:1400}
  audio.wg.gain.setTargetAtTime((on||state==='done')&&!muted&&(wx==='rain'||wx==='storm')?(wx==='rain'?0.05:0.07):0,t,0.4);
  audio.ng.gain.setTargetAtTime(on&&car.surf!=='off'?clamp((slip-1.5)/10,0,1)*(loose?0.22:0.12):0,t,0.06);
}

// ---------- input ----------
const keys={}; let camMode=+(store.get('cam')??(RICH?1:0))||0, prevPadReset=false; $('#fps').hidden=store.get('fps')!=='1';
addEventListener('keydown',e=>{
  if(e.target.tagName==='INPUT')return;
  keys[e.code]=true; if(/^(Arrow|Key[WASD]$|Space)/.test(e.code))setTouch(false);
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code))e.preventDefault();
  if(e.code==='KeyR'&&state==='race')resetCar();
  if(e.code==='KeyC'){camMode^=1;store.set('cam',camMode)}
  if(e.code==='KeyF'){$('#fps').hidden^=1;store.set('fps',$('#fps').hidden?'0':'1')}
  if(e.code==='KeyQ'){setQuality({ultra:'high',high:'low',low:'lite',lite:'minimum',minimum:'high'}[quality]);say('Graphics '+quality.toUpperCase(),1.5)}
  if(e.code==='KeyM'){muted=!muted;store.set('muted',muted?'1':'0')}
  if(e.code==='Escape'&&state!=='menu'&&state!=='editor')(track?.custom&&fromEditor?openEditor:showMenu)();
  if(state==='editor'&&(e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){ed.pts.pop();saveDraft();drawEditor()}
});
addEventListener('keyup',e=>keys[e.code]=false);
addEventListener('blur',()=>{for(const k in keys)keys[k]=false;fingers.clear();readFingers()});
// ---------- touch controls ----------
// shown from the start on tablets and phones, and on any other screen once it is touched; a driving key or a controller hides them.
// Every finger is tracked by itself, so steering and pedals work together and a thumb can slide from one button to the next
const fingers=new Map(), pad={steer:0,gas:0,brake:0}, isTouch=()=>document.body.classList.contains('touch'), setTouch=on=>{if(on!==isTouch())document.body.classList.toggle('touch',on)};
// the buttons are made here, not in index.html: browsers can keep an old copy of the page for a while, and it must still work with a new game.js
$('#hud').insertAdjacentHTML('afterend','<div id="touch"><div class="tpad" id="tLeft" aria-label="Steer left">◀\uFE0E</div><div class="tpad" id="tRight" aria-label="Steer right">▶\uFE0E</div><div class="tpad" id="tBrake">Brake</div><div class="tpad" id="tGas">Throttle</div></div>');
function readFingers(){
  const inside=(id,m,p)=>{const r=$(id).getBoundingClientRect();return p.x>r.left-m&&p.x<r.right+m&&p.y>r.top-m&&p.y<r.bottom+m};
  const held=id=>[...fingers.values()].some(p=>inside(id,6,p)), on={tLeft:held('#tLeft'),tRight:held('#tRight'),tGas:held('#tGas'),tBrake:held('#tBrake')};
  pad.steer=on.tLeft-on.tRight; pad.gas=+on.tGas; pad.brake=+on.tBrake;   // + is left
  for(const id in on)$('#'+id).classList.toggle('on',on[id]);
}
$('#touch').addEventListener('touchstart',e=>e.preventDefault(),{passive:false});   // no text selection, magnifier or late click
addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'){setTouch(true);if(state==='count'&&race.intro>0&&race.intro<INTRO-0.6)race.intro=0}   // a tap skips the fly-in
  if(!$('#touch').contains(e.target))return;
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});readFingers();
});
addEventListener('pointermove',e=>{const p=fingers.get(e.pointerId);if(p){p.x=e.clientX;p.y=e.clientY;readFingers()}});
for(const ev of['pointerup','pointercancel'])addEventListener(ev,e=>{if(fingers.delete(e.pointerId))readFingers()});
for(const ev of['touchend','click'])addEventListener(ev,()=>{if(isTouch())ensureAudio()},true);   // Safari only lets sound start inside a tap, and stages start a few frames after it
document.addEventListener('gesturestart',e=>e.preventDefault());   // Safari's pinch zoom of the whole page
document.addEventListener('visibilitychange',()=>{if(!audio)return;document.hidden?audio.ctx.suspend():audio.ctx.resume()});   // the game stops drawing in a hidden tab, so silence the engine too
// after the line the car drives itself: brakes firmly and steers along the road until it stops, then stays put
function pullUp(){
  const t=track, n=t.n, i=t.loop?(car.idx+8)%n:Math.min(car.idx+8,n);
  const want=Math.atan2(t.px[i]-car.x,t.pz[i]-car.z), e=((want-car.h+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
  return {steer:clamp(e*2.5,-1,1),throttle:0,brake:car.vf>0.5?1:0,hand:false,hold:true};
}
function readInput(){
  let steer=0,throttle=0,brake=0,hand=!!keys.Space;
  if(keys.ArrowLeft||keys.KeyA)steer+=1; if(keys.ArrowRight||keys.KeyD)steer-=1;   // +steer turns left on screen
  if(keys.ArrowUp||keys.KeyW)throttle=1; if(keys.ArrowDown||keys.KeyS)brake=1;
  if(pad.steer)steer=pad.steer; throttle=Math.max(throttle,pad.gas); brake=Math.max(brake,pad.brake);
  const gp=navigator.getGamepads?.()[0];
  if(gp){
    if(!fingers.size&&(Math.abs(gp.axes[0]||0)>0.3||gp.buttons.some(b=>b.pressed)))setTouch(false);
    const ax=gp.axes[0]||0; if(Math.abs(ax)>0.12)steer=-ax;
    throttle=Math.max(throttle,gp.buttons[7]?.value||0); brake=Math.max(brake,gp.buttons[6]?.value||0);
    if(gp.buttons[0]?.pressed||gp.buttons[2]?.pressed)hand=true;
    const r=!!gp.buttons[3]?.pressed; if(r&&!prevPadReset&&state==='race')resetCar(); prevPadReset=r;
  }
  return {steer,throttle,brake,hand};
}

// ---------- race flow ----------
let state='menu', race=null, msgTimer=0, fromEditor=false;
const fmt=t=>{const m=Math.floor(t/60),s=t-m*60;return m+':'+(s<10?'0':'')+s.toFixed(2)};
const dailyCode=()=>'DAILY-'+new Date().toISOString().slice(0,10);
const clean=s=>(s=s.trim()).startsWith('E.')?s.replace(/[^A-Za-z0-9_.-]/g,'').slice(0,6000):s.toUpperCase().replace(/[^A-Z0-9-]/g,'').slice(0,20);
const medalFor=t=>(track.medals.find(([,m])=>t<=m)||['NO MEDAL'])[0];
function say(t,secs=2,colour=''){$('#msg').textContent=t;$('#msg').style.color=colour;msgTimer=secs}
const bestSplits=()=>{try{return JSON.parse(store.get('splits-'+hashStr(race.code))||'[]')}catch{return []}};
function checkpoint(){
  const t=race.t+race.pen, b=bestSplits()[race.next]; race.splits.push(t);
  const delta=b?t-b:null;
  say('CHECKPOINT '+(race.next+1)+' · '+fmt(t)+(delta===null?'':'  '+(delta<=0?'−':'+')+Math.abs(delta).toFixed(2)),2.5,delta===null?'':delta<=0?'#4fd18b':'#ff5a4a');
  beep(delta!==null&&delta<=0?1320:990,0.12); race.next++;
}
// mini-map: the road drawn once into a spare canvas, then copied each frame with the car on top
const mapEl=$('#map'), mapG=mapEl.getContext('2d'), mapBg=document.createElement('canvas'); mapBg.width=mapBg.height=mapEl.width; let mapT=null;
// draws a stage from above into a canvas and returns the world-to-canvas mapping
function drawTrackMap(t,cv){
  let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9; for(let i=0;i<=t.n;i++){x0=Math.min(x0,t.px[i]);x1=Math.max(x1,t.px[i]);z0=Math.min(z0,t.pz[i]);z1=Math.max(z1,t.pz[i])}
  const S=cv.width, k=(S-40)/Math.max(x1-x0,z1-z0), ox=(S-(x1-x0)*k)/2, oz=(S-(z1-z0)*k)/2;
  const T=(x,z)=>[S-(ox+(x-x0)*k),S-(oz+(z-z0)*k)];   // +z is up and -x is right, matching the view when the car heads along +z
  const g=cv.getContext('2d'); g.clearRect(0,0,S,S); g.lineJoin=g.lineCap='round';
  const path=()=>{g.beginPath();for(let i=0;i<=t.n;i+=2)g.lineTo(...T(t.px[i],t.pz[i]))};
  path();g.strokeStyle='#0d0e0cb3';g.lineWidth=14;g.stroke(); path();g.strokeStyle='#f2eee6';g.lineWidth=5;g.stroke();
  g.fillStyle='#0d0e0c';for(const i of t.cps){const [x,y]=T(t.px[i],t.pz[i]);g.beginPath();g.arc(x,y,6,0,7);g.fill()}
  const [sx,sy]=T(t.px[t.start],t.pz[t.start]); g.fillStyle='#ff7a1a';g.fillRect(sx-7,sy-7,14,14);
  return T;
}
function mapBase(t){mapT=drawTrackMap(t,mapBg)}
function drawMap(){
  if(!mapT)return; const S=mapEl.width; mapG.clearRect(0,0,S,S); mapG.drawImage(mapBg,0,0);
  const [x,y]=mapT(car.x,car.z); mapG.fillStyle='#ff7a1a';mapG.strokeStyle='#0d0e0c';mapG.lineWidth=4;mapG.beginPath();mapG.arc(x,y,10,0,7);mapG.fill();mapG.stroke();
}
function resetCar(){placeCar(car.idx);race.pen+=5;loseCombo();say('+5s back on the road')}
// ---------- drift and jump points ----------
// sliding sideways at speed on the road (a drift) or a jump scores into a combo. Every drift of 0.6 s or more and every jump of
// 0.4 s or more adds 1 to the multiplier (up to x5). The combo banks after 1.6 s with no drifting; a crash or R loses it.
// Points never change the stage time, so medals and best times stay as they are.
const COMBO_T=1.6;
function scoreStep(dt){
  const sp=Math.hypot(car.vx,car.vz), ang=Math.atan2(Math.abs(car.vr),Math.max(1,car.vf));
  if(!car.air&&car.surf!=='off'&&sp>9&&car.vf>3&&ang>0.22){race.cp+=sp*(ang-0.15)*120*dt*race.mult;race.dr+=dt;race.ct=COMBO_T;race.kind='DRIFT'}
  else{if(race.dr>=0.6)race.mult=Math.min(5,race.mult+1);race.dr=0;if(race.cp>0&&!car.air){race.ct-=dt;if(race.ct<=0)bankCombo()}}
}
const fmtPts=n=>Math.round(n).toLocaleString('en-GB');
function bankCombo(quiet){if(race.cp>=1){race.pts+=Math.round(race.cp);if(!quiet)say('+'+fmtPts(race.cp)+' points',1.4,'#e8bb4c')}race.cp=0;race.mult=1;race.dr=0}
function loseCombo(){if(race?.cp>=1)say('Combo lost',1.2);if(race){race.cp=0;race.mult=1;race.dr=0}}
function startStage(code,editor=false){
  code=clean(code); if(!code)return false;
  if(document.body.classList.contains('busy'))return true;   // already building one
  if(!track||track.code!==code||!track.line){const t=track?.code===code?track:makeTrack(code);if(!t){alert(code.startsWith('E.')?'That track code is broken or the track is too short.':'Bad stage code.');return false}
    // building and planning the racing line take a moment (seconds on a slow laptop): show the notice first, build on the next frames, then start
    document.body.classList.add('busy');requestAnimationFrame(()=>requestAnimationFrame(()=>{if(track!==t){track=t;buildStage(track)}try{planLine(track)}catch(e){console.warn('racing line failed',e);track.line={t:Infinity}}
      // warm-up behind the notice: compile every shader (day/night lights change them) so the first race frame doesn't stutter
      try{renderer.compile(scene,camera);placeCar(track.start);LITE?renderer.render(scene,camera):composer.render()}catch(e){}
      document.body.classList.remove('busy');startStage(code,editor)}));return true}
  fromEditor=editor; placeCar(track.start);
  race={code,t:0,pen:0,next:0,splits:[],count:3.2,intro:INTRO,outro:0,pts:0,cp:0,mult:1,ct:0,dr:0,kind:''};
  state='count'; ensureAudio(); mud=0; cake=0.5*(track.biome.name==='Alpine'); trauma=0;
  for(const id of['#menu','#done','#finishFlash','#hud'])$(id).classList.remove('on'); $('#editor').classList.remove('on'); $('#count').textContent='';
  $('#bar').querySelectorAll('.tick').forEach(e=>e.remove());
  for(const i of track.cps){const t=document.createElement('div');t.className='tick';t.style.left=((i-track.start)/(track.finish-track.start)*100)+'%';$('#bar').append(t)}
  $('#target').innerHTML=track.medals.map(([m,t])=>m+' '+fmt(t)).join('<br>');
  mapBase(track);
  $('#intro').innerHTML=`<b>${track.biome.name.toUpperCase()}${track.night?' BY NIGHT':''}</b><span>${track.custom?'Custom track':'Stage '+code} · ${stageInfo(track)}</span>`; $('#intro').classList.add('on');
  history.replaceState(null,'','?stage='+encodeURIComponent(code));
  return true;
}
const INTRO=2.8, OUTRO=2.2;
const count=(k,word)=>k+' '+word+(k===1?'':'s');   // non-breaking space keeps "1 jump" on one line
const stageInfo=t=>`${((t.finish-t.start)*STEP/1000).toFixed(1)} km ${t.loop?'loop':'stage'}${t.night?' at night':''}${WEATHER[t.weather]?.name?' '+WEATHER[t.weather].name:''} · ${count(t.features.filter(f=>f.type==='jump').length,'jump')} · ${count(t.features.filter(f=>f.type==='drop').length,'drop')}`;
function finish(){
  // slow-motion pass first; the results card slides in after it
  state='done'; race.outro=OUTRO; race.prevBest=+store.get('best-'+hashStr(race.code))||0;
  const total=race.t+race.pen, key='best-'+hashStr(race.code), prev=race.prevBest;
  if(!prev||total<prev){store.set(key,total.toFixed(2));store.set('splits-'+hashStr(race.code),JSON.stringify(race.splits))}
  bankCombo(true); race.prevPts=+store.get('pts-'+hashStr(race.code))||0; if(race.pts>race.prevPts)store.set('pts-'+hashStr(race.code),race.pts);
  beep(1760,0.4); $('#hud').classList.remove('on'); say('');
  $('#finishFlash').innerHTML='<small>FINISH</small>'+fmt(total); $('#finishFlash').classList.add('on');
}
function showResults(){
  const total=race.t+race.pen, prev=race.prevBest; $('#finishFlash').classList.remove('on');
  $('#doneCode').textContent=(track.custom?'Custom track':'Stage '+race.code)+(race.pen?' · includes '+race.pen+'s penalty':'');
  const m=medalFor(total), MC={GOLD:'#e8bb4c',SILVER:'#c9ced5',BRONZE:'#c8844f'}, best=bestSplits();
  $('#done').style.setProperty('--medal',MC[m]||'var(--ink)'); $('#medal').hidden=!MC[m];
  $('#medalPos').textContent={GOLD:'1',SILVER:'2',BRONZE:'3'}[m]||'';
  $('#doneTitle').textContent=MC[m]?m[0]+m.slice(1).toLowerCase():'Stage complete';
  $('#doneTime').textContent=fmt(total);
  $('#doneDelta').textContent=!prev?'First finish on this stage':Math.abs(total-prev)<0.005?'Matches your best':total<prev?'New best · '+(prev-total).toFixed(2)+' s faster':'+'+(total-prev).toFixed(2)+' s off your best ('+fmt(prev)+')';
  $('#ladder').innerHTML=track.medals.map(([n,t])=>`<li class="${n===m?'on':''}"><span><i style="background:${MC[n]}"></i>${n[0]+n.slice(1).toLowerCase()}</span><b>${fmt(t)}</b></li>`).join('');
  $('#doneSplits').innerHTML=race.splits.map((s,i)=>`<li><span>Split ${i+1}</span>${best[i]&&Math.abs(s-best[i])>=0.005?`<small>${s-best[i]<=0?'−':'+'}${Math.abs(s-best[i]).toFixed(2)}</small>`:''}<b>${fmt(s)}</b></li>`).join('');
  $('#donePts').textContent=race.pts?fmtPts(race.pts)+' drift and jump points'+(!race.prevPts?'':race.pts>race.prevPts?' · new best':' · best '+fmtPts(race.prevPts)):'No drift or jump points this time';
  $('#done').classList.add('on'); $('#share').textContent='Copy challenge link';
  $('#editThis').hidden=!track.custom;
}
let autoDropped2=false;   // set when LOW is still too slow (see the FPS check)
function showMenu(){
  if(autoDropped2&&!ULTRA){setQuality(LITE?'minimum':'lite');return}   // LOW (or LITE) was still too slow in the last race: reload one step lighter now, between races
  state='menu'; for(const id of['#settings','#done','#hud','#intro','#finishFlash'])$(id).classList.remove('on'); $('#editor').classList.remove('on'); $('#menu').classList.add('on');
  const b=+store.get('best-'+hashStr(dailyCode())); $('#dailyBest').textContent=b?'best '+fmt(b):new Date().toISOString().slice(0,10);
  if(track){$('#stageInfo').textContent=(track.code===dailyCode()?"Today's stage":track.custom?'Custom track':'Stage '+track.code)+' · '+track.biome.name+' · '+stageInfo(track);drawTrackMap(track,$('#menuMap'))}
  history.replaceState(null,'',location.pathname);
}
const linkFor=code=>location.origin+location.pathname+'?stage='+encodeURIComponent(code);
function copy(text,btn,done){navigator.clipboard?.writeText(text).then(()=>btn.textContent=done,()=>prompt('Copy this link:',text))}
$('#daily').onclick=()=>startStage(dailyCode());
$('#random').onclick=()=>{const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let c='';for(let i=0;i<5;i++)c+=a[Math.floor(Math.random()*a.length)];startStage(c)};
$('#go').onclick=()=>startStage($('#code').value);
$('#code').onkeydown=e=>{if(e.key==='Enter')startStage($('#code').value)};
$('#retry').onclick=()=>startStage(race.code,fromEditor);
$('#toMenu').onclick=showMenu;
// settings screen: each row is a row of buttons; the lit one is the current value, and every choice is saved
const SET={quality:{get:()=>quality,set:v=>setQuality(v)}, car:{get:()=>carType,set:v=>setCarType(v)}, cam:{get:()=>String(camMode),set:v=>{camMode=+v;store.set('cam',v)}},
  sound:{get:()=>muted?'0':'1',set:v=>{muted=v==='0';store.set('muted',muted?'1':'0')}}, fps:{get:()=>$('#fps').hidden?'0':'1',set:v=>{$('#fps').hidden=v==='0';store.set('fps',v)}}};
const drawSettings=()=>{for(const g of document.querySelectorAll('.seg'))for(const b of g.children)b.classList.toggle('on',b.dataset.v===SET[g.dataset.set].get())};
for(const g of document.querySelectorAll('.seg'))g.onclick=e=>{const v=e.target.dataset?.v;if(v!=null){SET[g.dataset.set].set(v);drawSettings()}};
drawSettings();   // the car Type picker in the menu shows its choice straight away
$('#openSettings').onclick=()=>{$('#menu').classList.remove('on');$('#settings').classList.add('on');drawSettings()};
$('#setBack').onclick=showMenu;
$('#editThis').onclick=()=>{ed.pts=track.custom.p.map(q=>[...q]);ed.biome=track.custom.b;saveDraft();openEditor(true)};
$('#share').onclick=()=>copy('I did '+fmt(race.t+race.pen)+(race.pts?' and '+fmtPts(race.pts)+' points':'')+' on '+(track.custom?'my Skidline track':'Skidline stage '+race.code)+'. Beat it: '+linkFor(race.code),$('#share'),'Copied. Send it to a friend');
COLOURS.forEach((c,i)=>{const s=document.createElement('button');s.className='sw';s.style.background=c;s.setAttribute('aria-label','Car colour '+(i+1));
  if(paint.color.getHexString()===new THREE.Color(c).getHexString())s.classList.add('on');
  s.onclick=()=>{paint.color.set(c);store.set('colour',i);document.querySelectorAll('.sw').forEach(e=>e.classList.toggle('on',e===s))};$('#swatches').append(s)});

// ---------- track editor (top-down map, x is flipped so left on the map is left when driving) ----------
const edCanvas=$('#edCanvas'), ectx=edCanvas.getContext('2d');
const ed={pts:[],biome:0,brush:0,vx:0,vz:300,s:0.5,drag:null};
try{const d=JSON.parse(store.get('draft')||'null');if(d&&Array.isArray(d.p)){ed.pts=d.p;ed.biome=d.b||0}}catch{}
const saveDraft=()=>store.set('draft',JSON.stringify({b:ed.biome,p:ed.pts}));
const toScreen=(x,z)=>[edCanvas.width/2-(x-ed.vx)*ed.s,edCanvas.height/2-(z-ed.vz)*ed.s];
const toWorld=(sx,sy)=>[ed.vx-(sx-edCanvas.width/2)/ed.s,ed.vz-(sy-edCanvas.height/2)/ed.s];
function openEditor(recentre=false){
  state='editor'; for(const id of['#menu','#done','#hud','#intro','#finishFlash'])$(id).classList.remove('on'); $('#editor').classList.add('on');
  if(recentre&&ed.pts.length){let a=0,b=0;ed.pts.forEach(p=>{a+=p[0];b+=p[1]});ed.vx=a/ed.pts.length;ed.vz=b/ed.pts.length}
  history.replaceState(null,'',location.pathname); drawEditor();
}
function drawEditor(){
  const dpr=devicePixelRatio||1; edCanvas.width=innerWidth*dpr; edCanvas.height=innerHeight*dpr; ectx.setTransform(1,0,0,1,0,0);
  const c=ectx, Wd=edCanvas.width, Hd=edCanvas.height, biome=BIOMES[ed.biome];
  c.fillStyle='#'+new THREE.Color(biome.ground).multiplyScalar(0.55).getHexString(); c.fillRect(0,0,Wd,Hd);
  c.strokeStyle='#ffffff14'; c.lineWidth=1;
  const step=50*ed.s; if(step>8){const [ox,oy]=toScreen(0,0);for(let x=ox%step;x<Wd;x+=step){c.beginPath();c.moveTo(x,0);c.lineTo(x,Hd);c.stroke()}for(let y=oy%step;y<Hd;y+=step){c.beginPath();c.moveTo(0,y);c.lineTo(Wd,y);c.stroke()}}
  const P=ed.pts; let len=0;
  if(P.length>=2){
    const ctrl=P.map(p=>new THREE.Vector3(p[0],0,p[1])), curve=new THREE.CatmullRomCurve3(ctrl,false,'centripetal');
    len=curve.getLength(); const m=Math.max(2,Math.floor(len/3)), pts=curve.getSpacedPoints(m);
    c.lineCap='round'; c.lineWidth=Math.max(4,W*2*ed.s);
    for(let i=0;i<m;i++){
      const seg=Math.min(P.length-2,Math.floor(curve.getUtoTmapping(i/m)*(P.length-1)));
      c.strokeStyle='#'+new THREE.Color(SURF[SURF_KEYS[P[seg][2]]].col).getHexString();
      const [a,b]=toScreen(pts[i].x,pts[i].z),[d,e]=toScreen(pts[i+1].x,pts[i+1].z); c.beginPath();c.moveTo(a,b);c.lineTo(d,e);c.stroke();
    }
  }
  P.forEach((p,i)=>{const [x,y]=toScreen(p[0],p[1]);c.beginPath();c.arc(x,y,7*dpr,0,7);c.fillStyle=i===0?'#4fd18b':i===P.length-1?'#f4efe6':'#ff7a1a';c.fill();c.lineWidth=2*dpr;c.strokeStyle='#151714';c.stroke()});
  document.querySelectorAll('[data-brush]').forEach(b=>b.classList.toggle('on',+b.dataset.brush===ed.brush));
  document.querySelectorAll('[data-biome]').forEach(b=>b.classList.toggle('on',+b.dataset.biome===ed.biome));
  const ok=len>=180;
  $('#edInfo').innerHTML=(P.length?`${P.length} points · ${Math.round(len)} m${ok?'':' · needs at least 180 m'}<br>`:'')+(isTouch()?'Tap to add a point (green is the start). Drag a point to move it. Tap a point to paint it with the chosen surface. Hold a point to delete it. Drag empty space to pan, pinch to zoom.':'Click to add a point (green is the start). Drag a point to move it. Click a point to paint it with the chosen surface. Right-click a point to delete it. Drag empty space to pan, scroll to zoom.')+' Where the road crosses itself, one part becomes a bridge.';
  $('#edDrive').disabled=$('#edShare').disabled=!ok;
}
const dprPos=e=>[e.offsetX*(devicePixelRatio||1),e.offsetY*(devicePixelRatio||1)];
const hitPoint=(sx,sy,r=12)=>{let hit=-1,best=r*(devicePixelRatio||1);ed.pts.forEach((p,i)=>{const [x,y]=toScreen(p[0],p[1]),d=Math.hypot(x-sx,y-sy);if(d<best){best=d;hit=i}});return hit};   // the nearest point within reach
const zoomAt=(sx,sy,k)=>{const [wx,wz]=toWorld(sx,sy);ed.s=clamp(ed.s*k,0.08,4);const [nx,nz]=toWorld(sx,sy);ed.vx+=wx-nx;ed.vz+=wz-nz};
const edTouch=new Map(); let edHold=0;   // fingers on the map: two of them pinch and pan, one held still on a point deletes it
const pinch=()=>{const [a,b]=[...edTouch.values()];return{x:(a[0]+b[0])/2,y:(a[1]+b[1])/2,d:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]))}};
edCanvas.addEventListener('contextmenu',e=>e.preventDefault());
edCanvas.addEventListener('pointerdown',e=>{
  const touch=e.pointerType==='touch', [sx,sy]=dprPos(e), hit=hitPoint(sx,sy,touch?22:12);
  clearTimeout(edHold);
  if(touch){edTouch.set(e.pointerId,[sx,sy]);if(edTouch.size>1){edCanvas.setPointerCapture(e.pointerId);ed.drag=null;return}}
  if(e.button===2){if(hit>=0){ed.pts.splice(hit,1);saveDraft();drawEditor()}return}
  edCanvas.setPointerCapture(e.pointerId);
  ed.drag={hit,sx,sy,moved:false,vx:ed.vx,vz:ed.vz};
  if(touch&&hit>=0){const d=ed.drag;edHold=setTimeout(()=>{if(ed.drag!==d||d.moved)return;ed.drag=null;ed.pts.splice(hit,1);saveDraft();drawEditor()},550)}
});
edCanvas.addEventListener('pointermove',e=>{
  if(edTouch.has(e.pointerId)){
    const two=edTouch.size===2, a=two&&pinch(); edTouch.set(e.pointerId,dprPos(e));
    if(two){const b=pinch();ed.vx+=(b.x-a.x)/ed.s;ed.vz+=(b.y-a.y)/ed.s;zoomAt(b.x,b.y,b.d/a.d);drawEditor();return}
  }
  if(!ed.drag)return; const [sx,sy]=dprPos(e), d=ed.drag;
  if(Math.hypot(sx-d.sx,sy-d.sy)>(e.pointerType==='touch'?10:5)*(devicePixelRatio||1))d.moved=true;
  if(!d.moved)return;
  if(d.hit>=0){const [x,z]=toWorld(sx,sy);ed.pts[d.hit][0]=Math.round(x);ed.pts[d.hit][1]=Math.round(z)}
  else{ed.vx=d.vx+(sx-d.sx)/ed.s;ed.vz=d.vz+(sy-d.sy)/ed.s}
  drawEditor();
});
edCanvas.addEventListener('pointercancel',e=>{clearTimeout(edHold);edTouch.delete(e.pointerId);ed.drag=null;saveDraft()});
edCanvas.addEventListener('pointerup',e=>{
  clearTimeout(edHold); edTouch.delete(e.pointerId);
  const d=ed.drag; ed.drag=null; if(!d)return;
  if(!d.moved){
    if(d.hit>=0)ed.pts[d.hit][2]=ed.brush;
    else{const [x,z]=toWorld(d.sx,d.sy),l=ed.pts[ed.pts.length-1];if(!l||Math.hypot(x-l[0],z-l[1])>=5)ed.pts.push([Math.round(x),Math.round(z),ed.brush])}
  }
  saveDraft(); drawEditor();
});
edCanvas.addEventListener('wheel',e=>{e.preventDefault();zoomAt(...dprPos(e),Math.exp(-e.deltaY*0.0015));drawEditor()},{passive:false});
document.querySelectorAll('[data-brush]').forEach(b=>b.onclick=()=>{ed.brush=+b.dataset.brush;drawEditor()});
document.querySelectorAll('[data-biome]').forEach(b=>b.onclick=()=>{ed.biome=+b.dataset.biome;saveDraft();drawEditor()});
$('#edUndo').onclick=()=>{ed.pts.pop();saveDraft();drawEditor()};
$('#edClear').onclick=()=>{if(!ed.pts.length||confirm('Clear the whole track?')){ed.pts=[];saveDraft();drawEditor()}};
$('#edDrive').onclick=()=>startStage(encodeCustom(ed.biome,ed.pts),true);
$('#edShare').onclick=()=>copy(linkFor(encodeCustom(ed.biome,ed.pts)),$('#edShare'),'Link copied');
$('#edBack').onclick=showMenu;
$('#openEditor').onclick=()=>openEditor(true);

// ---------- start up ----------
const challenge=new URLSearchParams(location.search).get('stage');
let first=challenge?makeTrack(clean(challenge)):null;
if(first){
  const c=first.code; $('#code').value=c.startsWith('E.')?'':c;
  const b=document.createElement('button'); b.className='btn main'; b.textContent=first.custom?"Play your friend's custom track":'Play challenge '+c; b.onclick=()=>startStage(c);
  $('#challenge').append(b); $('#daily').classList.remove('main');
}
setQuality(quality);
track=first||makeTrack(dailyCode()); buildStage(track); placeCar(track.start); showMenu(); document.body.classList.remove('loading');
if(first)history.replaceState(null,'','?stage='+encodeURIComponent(first.code));

// ---------- main loop ----------
// HUD: write to the page only when a value changes (every write makes the browser restyle the HUD)
const hudP=$("#pts"), hudC=$("#combo"), hudT=$("#time"), hudV=$("#speed"), hudS=$("#surface"), hudF=$("#fill"), put=(o,v,k="textContent")=>{v=String(v);if(o[k]!==v)o[k]=v};
let last=performance.now(), acc=0, camH=car.h, orbit=0, fpsN=0, fpsT=0, fpsT2=0, slow=0, autoDropped=false;
const prev={x:car.x,y:car.y,z:car.z,h:car.h,pitch:car.pitch};
const camPos=new THREE.Vector3(), look=new THREE.Vector3();
camera.position.set(car.x,car.y+20,car.z-20);
function frame(now){
  // time comes from one clock: the frame timestamp can run on a different clock from performance.now (backwards, in some tabs)
  const t=performance.now(), raw=(t-last)/1000, dt=clamp(raw,0,0.05); last=t;
  if(state==='editor')return;
  fpsN++; fpsT+=clamp(raw,0,1); fpsT2+=clamp(raw,0,1)**2;   // real time, so the counter can show below 20 FPS
  if(fpsT>=0.5){const fps=fpsN/fpsT, mean=fpsT/fpsN, jit=Math.sqrt(Math.max(0,fpsT2/fpsN-mean*mean));
    // battery saver caps Chrome at 30 (or 20) FPS with very even frames; a struggling computer gives uneven ones. Only the second counts as slow
    const capped=jit<0.003&&[1/30,1/20].some(c=>Math.abs(mean-c)<0.0025);$('#fps').textContent=Math.round(fps)+' FPS · '+quality.toUpperCase()+(resScale<1?' · '+Math.round(resScale*100)+'% res':'');fpsN=fpsT=fpsT2=0;
    // if the computer can't keep up while racing, drop to low quality once rather than stutter
    slow=state==='race'&&fps<40&&!capped?slow+1:0;
    if(state==='race'&&!capped){const r=fps<45?Math.max(0.6,resScale-0.1):fps>57?Math.min(1,resScale+0.05):resScale;if(r!==resScale){resScale=r;applyRes()}} if(slow>=6&&quality==='high'&&!autoDropped){autoDropped=true;setQuality('low');say('Graphics set to LOW for smoothness'+(isTouch()?'':' · Q to change'),3)}
    else if(slow>=10&&(quality==='low'||quality==='lite')&&fps<30&&!autoDropped2){autoDropped2=true;say('Still slow: '+(LITE?'MINIMUM':'LITE')+' graphics from the next menu',4)}}
  const inp=readInput(), H=1/120;
  windU.value=now/1000; animateCrowd(now/1000); animateBirds(now/1000); animateSnow(now/1000); animateRain(now/1000); lightning(t/1000,dt); speedBlur.uniforms.uStr.value=state==='race'?clamp((Math.hypot(car.vx,car.vz)-14)/30,0,1)*(RICH&&calm.matches?0.006:0.022):0;
  if(state==='race'||state==='done'){
    let simDt=dt;
    if(state==='done'&&race.outro>0){simDt=dt*0.3;race.outro-=dt;if(race.outro<=0)showResults()}   // slow motion over the line
    acc+=simDt;
    while(acc>=H){
      prev.x=car.x;prev.y=car.y;prev.z=car.z;prev.h=car.h;prev.pitch=car.pitch;
      step(H,state==='race'?inp:pullUp());
      if(state==='race'){
        race.t+=H;
        if(race.next<track.cps.length&&car.idx>=track.cps[race.next])checkpoint();
        scoreStep(H);
        if(car.idx>=track.finish&&race.next===track.cps.length)finish();
      }
      acc-=H;
    }
  } else if(state==='count'&&race.intro>0){
    race.intro-=dt; if(inp.throttle&&race.intro<INTRO-0.6)race.intro=0;   // press throttle to skip the fly-in
    if(race.intro<=0){$('#intro').classList.remove('on');$('#hud').classList.add('on')}
  } else if(state==='count'){
    const before=Math.ceil(race.count); race.count-=dt; const c=Math.ceil(race.count);
    if(c!==before&&c>0&&c<=3)beep(660);
    {const el=$('#count'),t=race.count>0&&c<=3?String(c):'';if(el.textContent!==t){el.textContent=t;el.classList.remove('pop');void el.offsetWidth;if(t)el.classList.add('pop')}}   // restart the punch for each new number
    if(race.count<=0){state='race';say('GO',1);beep(1320,0.3)}
  }
  // draw the car between its last two physics positions, so motion is smooth at any screen refresh rate
  const al=(state==='race'||state==='done')?acc/H:1, L=(a,b)=>a+(b-a)*al;
  const P={x:L(prev.x,car.x),y:L(prev.y,car.y),z:L(prev.z,car.z),h:L(prev.h,car.h),pitch:L(prev.pitch,car.pitch)};
  if(al===1)Object.assign(prev,P);
  carRoot.position.set(P.x,P.y,P.z); carRoot.rotation.y=P.h; carRoot.rotation.x=-P.pitch;
  // the body leans on its springs: it eases over, so a tapped key never tips it in a single frame
  const ease=1-Math.exp(-10*dt), lean=activeBody.rotation;
  lean.z+=(clamp(-car.vr*0.012-car.yawV*Math.abs(car.vf)*0.0025,-0.12,0.12)-lean.z)*ease;
  lean.x+=(clamp(-car.throttle*0.02,-0.05,0.05)-lean.x)*ease;
  brakeMat.emissiveIntensity=(car.brake>0&&car.vf>0.5)||car.hand?3:track?.night?1.4:RICH?0.5:0.2;   // tail lights are on at night
  fronts.forEach(p=>p.rotation.y=car.steer*0.45); spins.forEach(s=>s.rotation.x+=car.vf*dt/(0.41*CARS[carType].ws));
  updateDust(dt); updateSkids(dt); updateAudio();
  placeSun(P.x+Math.sin(P.h)*(LITE?25:45),P.y,P.z+Math.cos(P.h)*(LITE?25:45));   // shadow box sits ahead of the car, where you look
  // camera: high angled view by default, C switches to a low chase view
  if(state==='menu'||(state==='done'&&race?.outro<=0)){
    // showroom: menu is a low shot from behind, so the START banner and the flags frame the car; results orbit closer to the side.
    // Both keep the car to the right of the menu panel.
    const menu=state==='menu'; orbit+=dt*(menu?0.1:0.12);
    const R=menu?9.5:10, ang=P.h+(menu?Math.PI-0.62+Math.sin(orbit)*0.3:2.2+Math.sin(orbit)*0.6);
    camPos.set(P.x+Math.sin(ang)*R,P.y+(menu?2.2:2.6)+Math.sin(orbit*0.7)*(menu?0.2:0.4),P.z+Math.cos(ang)*R);
    camera.position.lerp(camPos,1-Math.exp(-2.5*dt));
    const rx=Math.cos(ang), rz=-Math.sin(ang), wide=innerWidth>760?2.6:0;   // shift the aim left so the car appears right
    camera.lookAt(P.x-rx*wide,P.y+(menu?2.6:0.9),P.z-rz*wide); camH=P.h;
    if(camera.fov!==40){camera.fov=40;camera.updateProjectionMatrix()}
  } else if(state==='done'){
    // finish: low side camera tracking the car through the slow motion
    const ang=P.h+1.4; camPos.set(P.x+Math.sin(ang)*9,P.y+2.2,P.z+Math.cos(ang)*9);
    camera.position.lerp(camPos,1-Math.exp(-4*dt)); camera.lookAt(P.x,P.y+0.8,P.z);
  } else if(state==='count'&&race.intro>0){
    // fly-in: from high up ahead of the car, swinging round to the driving camera
    const k=1-race.intro/INTRO, e=k*k*(3-2*k), fx=Math.sin(P.h), fz=Math.cos(P.h), side=Math.cos(P.h), sideZ=-Math.sin(P.h);
    const s=new THREE.Vector3(P.x+fx*34+side*16,P.y+22,P.z+fz*34+sideZ*16), f=new THREE.Vector3(P.x-fx*16,P.y+15,P.z-fz*16);
    camera.position.copy(s.lerp(f,e)).add(camPos.set(0,Math.sin(k*Math.PI)*6,0));
    look.set(P.x+fx*8*e,P.y+0.8,P.z+fz*8*e); camera.lookAt(look); camH=P.h;
    if(camera.fov!==48){camera.fov=48;camera.updateProjectionMatrix()}
  } else {
    const spd=Math.hypot(car.vx,car.vz), velH=Math.atan2(car.vx,car.vz);
    // follow the direction of travel, not the nose: in a slide the nose swings fast but the path doesn't.
    // The turn speed is capped, because a fast-swinging camera sweeps the whole background and the screen smears it.
    const wrap=a=>((a+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI, w=car.vf>0?clamp((spd-2)/6,0,1):0;
    const target=P.h+wrap(velH-P.h)*w, maxTurn=(camMode?2.2:0.9)*dt;
    camH+=clamp(wrap(target-camH)*(1-Math.exp(-(camMode?6:3)*dt)),-maxTurn,maxTurn);
    const dist=camMode?(RICH?7:8):16, hgt=camMode?(RICH?2.7:3.4):15, ahead=camMode?5:8, fx=Math.sin(camH), fz=Math.cos(camH);
    // the camera keeps a fixed offset from the car (no position lag); crashes add a short shake
    trauma=Math.max(0,trauma-1.8*dt); const sh=trauma*trauma*0.7, tt=now/1000;
    camera.position.set(P.x-fx*dist+Math.sin(tt*37)*sh,P.y+hgt+Math.sin(tt*29+1)*sh,P.z-fz*dist+Math.sin(tt*41+2)*sh);
    look.set(P.x+fx*ahead,P.y+0.8,P.z+fz*ahead); camera.lookAt(look);
    const fov=camMode?62:48; if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
  }
  // HUD
  if(race&&state!=='menu'){
    put(hudP,race.pts?fmtPts(race.pts)+' PTS':''); put(hudC,race.cp>=1?race.kind+' '+fmtPts(race.cp)+(race.mult>1?' ×'+race.mult:''):'');
    put(hudT,fmt(race.t+race.pen)); put(hudV.firstChild,Math.round(Math.abs(car.vf)*3.6),'nodeValue'); put(hudS,SURF[car.surf].name);
    drawMap();
    put(hudF.style,clamp((car.idx-track.start)/(track.finish-track.start)*100,0,100).toFixed(1)+'%','width');
    if(msgTimer>0){msgTimer-=dt;if(msgTimer<=0)$('#msg').textContent=''}
  }
  sky.position.copy(camera.position); if(hills)hills.position.set(camera.position.x,P.y-8,camera.position.z);
  if(ULTRA&&fpsN===1)liteMats();   // also catches anything added after the stage was built
  for(const m of fogTiles)m.visible=camera.position.distanceTo(m.boundingSphere.center)-m.boundingSphere.radius<(scene.fog?.far??1e9);
  for(const [a,b] of lodPairs){const near=carRoot.position.distanceTo(a.boundingSphere.center)-a.boundingSphere.radius<LOD_D;a.visible&&=near;b.visible&&=!near}
  if(RICH){aimRays();firU.uMid.value.set(camera.position.x,camera.position.z);firU.uR.value=FIR_R;updateFields(now/1000);carRoot.updateMatrixWorld();cakeU.uToCar.value.copy(activeBody.matrixWorld).invert();cakeU.uToCar.value.elements[13]+=activeBody.position.y}   // measured from the leaning body, not the chassis, or the snow slides over the paint
  if(RICH)drawMirror();
  if(LITE)renderer.render(scene,camera); else composer.render(); if(skidAll){skidAll=false;skidMesh.instanceMatrix.clearUpdateRanges();skidMesh.instanceColor.clearUpdateRanges()}   // LITE draws straight to the screen: no full-screen effect passes
}
renderer.setAnimationLoop(frame);
window.__skid={updateFields,fields,get track(){return track},planLine,ensureAudio,get audio(){return audio},get scene(){return scene},placeCar,setQuality,car,cam:camera,makeTrack,keys,get race(){return race},get state(){return state},startStage,encodeCustom,ed,openEditor,drawEditor};   // handle for automated tests
