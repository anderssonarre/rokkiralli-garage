import {getDatabase} from '@netlify/database';
import {getStore} from '@netlify/blobs';
import type {Context} from '@netlify/functions';
import {handleAccount} from '../../server/accounts';
import {postgresAdapter} from '../../server/postgres.mjs';
export default async (req:Request,context:Context)=>{
 // Fail closed unless Netlify has authenticated the visitor at the private site gate.
 if(!context.user)return Response.json({error:'Öppna den privata Netlify-sidan och logga in med Netlify först.'},{status:401,headers:{'Cache-Control':'no-store'}});
 const headers=new Headers(req.headers);headers.set('oai-authenticated-user-id',context.user.id);headers.set('cf-connecting-ip',context.ip||'unknown');
 const isolated=context.deploy.context==='production'?'production':context.deploy.id;
 const store=getStore({name:'garage-files-'+isolated,consistency:'strong'});
 const files={async get(key:string){const data=await store.get(key,{type:'arrayBuffer'});return data?{body:data}:null;},async put(key:string,data:Uint8Array){await store.set(key,new Blob([data]));}};
 return handleAccount(new Request(req,{headers}),postgresAdapter(getDatabase().pool) as any,files as any);
};
export const config={path:'/api/account'};
