// Supabase's web editor accepts this self-contained index.ts. No customer data
// or secrets are read during the build. Install esbuild@0.25.12 outside the repo
// and set SP_ESBUILD_ROOT to that directory.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const product=resolve(root,'simulou-passou');
execFileSync(process.execPath,[resolve(product,'cloud/build-edge.mjs')]);
const files=JSON.parse(await readFile(resolve(product,'dist/edge-files.json'),'utf8'));
const source=resolve(product,'dist/edge-source');
for(const file of files){
  const dest=resolve(source,file.name);
  if(!dest.startsWith(source+'/')&&!dest.startsWith(source+'\\'))throw Error('Invalid source path');
  await mkdir(dirname(dest),{recursive:true});
  let content=file.content;
  if(file.name==='runtime/server.mjs'){
    const marker="if(typeof process!=='undefined'&&process.argv[1]&&import.meta.url===";
    const at=content.lastIndexOf(marker);
    if(at<0)throw Error('Standalone preview guard not found');
    content=content.slice(0,at)+'// Standalone preview listener omitted in the Edge-only bundle.\n';
  }
  await writeFile(dest,content);
}
const esbuild=await import(pathToFileURL(resolve(process.env.SP_ESBUILD_ROOT||root,'node_modules/esbuild/lib/main.js')));
const target=resolve(product,'dist/simulou-passou-api/index.ts');
await mkdir(dirname(target),{recursive:true});
await esbuild.build({entryPoints:[resolve(source,'index.ts')],outfile:target,bundle:true,format:'esm',platform:'node',target:'es2022',legalComments:'none',banner:{js:'// Generated from the canonical Simulou Passou runtime. No secrets included.'}});
console.log('Self-contained Edge entrypoint:',target);
