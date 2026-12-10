import {PGlite} from '@electric-sql/pglite';import ts from 'typescript';import fs from 'node:fs/promises';import {postgresAdapter} from '../server/postgres.mjs';
await fs.mkdir('.test-build',{recursive:true});await fs.writeFile('.test-build/accounts.mjs',ts.transpileModule(await fs.readFile('server/accounts.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText);
const {handleAccount}=await import('../.test-build/accounts.mjs');const pg=new PGlite();await pg.exec(await fs.readFile('netlify/database/migrations/20261109120000_garage.sql','utf8'));
const query=async(text,values)=>{const r=await pg.query(text,values);return {...r,rowCount:r.affectedRows};};
export const testDB=postgresAdapter({query,async connect(){return {query,release(){}};}});
const objects=new Map();const bucket={async put(key,data){objects.set(key,data.slice());},async get(key){return objects.has(key)?{body:objects.get(key)}:null;}};
export const testFetch=(url,opts)=>handleAccount(new Request(url,opts),testDB,bucket);export const dispose=()=>pg.close();
