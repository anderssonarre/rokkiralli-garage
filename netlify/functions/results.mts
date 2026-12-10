import type {Context} from '@netlify/functions';
import service from '../../server/results-service.cjs';
export default async(req:Request,context:Context)=>{
 if(!context.user)return Response.json({error:'Private site sign-in required'},{status:401,headers:{'Cache-Control':'no-store'}});
 const r=await service.handle(new URL(req.url).searchParams);const headers=new Headers(r.headers);headers.delete('Access-Control-Allow-Origin');headers.delete('Access-Control-Expose-Headers');
 return new Response(r.body,{status:r.status,headers});
};
export const config={path:'/api/results'};
