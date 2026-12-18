import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
const root=new URL('../',import.meta.url);
const module=readFileSync(new URL('cloud/meta-sync.mjs',root),'utf8').replace(/^export /gm,'');
const entry=readFileSync(new URL('cloud/meta-sync-index.ts',root),'utf8').replace(/^import .*\n/,'');
mkdirSync(new URL('dist/meta-sync/',root),{recursive:true});
writeFileSync(new URL('dist/meta-sync/index.ts',root),'// Generated from cloud/meta-sync.mjs and meta-sync-index.ts. No secrets.\n'+module+'\n'+entry);
