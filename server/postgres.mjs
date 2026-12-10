// Compatibility layer for the existing account service. Every value remains parameterized.
export function postgresAdapter(pool){
 function prepare(sql){let values=[];let i=0;const text=sql.replace(/\?/g,()=>'$'+(++i));
 const execute=async client=>{try{const r=await client.query(text,values);const rows=r.rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,typeof v==='bigint'||(['created_at','updated_at','expires_at'].includes(k)&&typeof v==='string')?Number(v):v])));return {results:rows,meta:{changes:r.rowCount??r.affectedRows??0}};}catch(e){if(e.code==='23505')throw Error('UNIQUE constraint');throw e;}};
 return {bind(...v){values=v;return this;},async first(){return (await execute(pool)).results[0]??null;},all(){return execute(pool);},run(){return execute(pool);},execute};}
 return {prepare,async batch(statements){const c=await pool.connect();try{await c.query('BEGIN');const out=[];for(const s of statements)out.push(await s.execute(c));await c.query('COMMIT');return out;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}};
}
