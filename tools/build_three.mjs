// node tools/build_three.mjs  -> vendor/three/three-<hash>.min.js: only the parts of three.js that js/game.js uses (needs esbuild: npm i --no-save esbuild).
// It finds the names in js/game.js by itself and points index.html at the new file. Run it again whenever game.js uses a THREE.something it did not
// use before; until then the full library still works: set the import map in index.html back to vendor/three/build/three.module.js and vendor/three/jsm/.
import fs from 'fs'; import path from 'path'; import {createHash} from 'crypto'; import {createRequire} from 'module'; import {fileURLToPath} from 'url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'), V=root+'/vendor/three';
const esbuild=createRequire(process.env.ESBUILD_DIR?path.resolve(process.env.ESBUILD_DIR)+'/x.js':root+'/x.js')('esbuild');
const src=fs.readFileSync(root+'/js/game.js','utf8'), core=[...new Set([...src.matchAll(/\bTHREE\.([A-Za-z0-9_]+)/g)].map(m=>m[1]))].sort();
const full=await import(V+'/build/three.module.js'), missing=core.filter(n=>!(n in full)); if(missing.length)throw Error('not in three.js: '+missing);
const addons=[...src.matchAll(/^import\s*\{([^}]+)\}\s*from\s*'three\/addons\/([^']+)'/gm)].map(m=>({names:m[1].trim(),file:m[2]}));
const entry=`export {${core.join(',')}} from 'three';\n`+addons.map(a=>`export {${a.names}} from 'three/addons/${a.file}';`).join('\n');
const out=await esbuild.build({stdin:{contents:entry,resolveDir:root},bundle:true,minify:true,format:'esm',target:'es2020',write:false,legalComments:'eof',treeShaking:true,
  plugins:[{name:'vendor',setup(b){b.onResolve({filter:/^three$/},()=>({path:V+'/build/three.module.js',sideEffects:false}));b.onResolve({filter:/^three\/addons\//},a=>({path:V+'/jsm/'+a.path.slice(13),sideEffects:false}))}}]});
const code=out.outputFiles[0].contents, name=`three-${createHash('sha256').update(code).digest('hex').slice(0,8)}.min.js`;   // a new name each time, so an old cached copy is never used
for(const f of fs.readdirSync(V))if(/^three-.*\.min\.js$/.test(f)&&f!==name)fs.unlinkSync(V+'/'+f);
fs.writeFileSync(V+'/'+name,code);
const url='./vendor/three/'+name, map={imports:{three:url,...Object.fromEntries(addons.map(a=>['three/addons/'+a.file,url]))}};
let html=fs.readFileSync(root+'/index.html','utf8');
html=html.replace(/(<link rel="modulepreload"[^>]*>\n)?<script type="importmap">.*?<\/script>/s,`<link rel="modulepreload" href="${url}">\n<script type="importmap">${JSON.stringify(map)}</script>`);
fs.writeFileSync(root+'/index.html',html); console.log(name,code.length,'bytes;',core.length,'names');
