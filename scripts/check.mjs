import fs from 'node:fs';import {build} from 'esbuild';
for(const f of ['public/index.html','public/icons/apple-touch-icon.png','public/icons/icon-192.png','public/icons/icon-512.png','public/icons/maskable-512.png','public/manifest.webmanifest'])if(!fs.existsSync(f))throw Error('Missing '+f);
for(const f of ['account','results'])await build({entryPoints:['netlify/functions/'+f+'.mts'],bundle:true,platform:'node',format:'esm',packages:'external',write:false});
console.log('PWA assets and both Netlify functions validated');
