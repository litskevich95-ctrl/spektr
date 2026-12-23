process.env.SPEKTR_HTTPS='1';
process.env.SPEKTR_TRIAL_REGISTRATION='1';
const make=require('./_lib/server');
async function sync(args={}){
 const r=await fetch('https://suslpyrajrlbxcciljjd.supabase.co/rest/v1/rpc/spektr_live',{method:'POST',headers:{apikey:'sb_publishable_45TCe7U8sEthb_LTcH0qlA_mu3g6W8M','Content-Type':'application/json'},body:JSON.stringify({gate:process.env.SPEKTR_GATE,...args})});
 if(!r.ok) throw Error('sync '+r.status);
 return r.json();
}
module.exports=async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 const fail=(status,error)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({error}))};
 try{
 const url=new URL(req.url,'https://localhost');
 const path=url.searchParams.get('endpoint')?'/api/'+url.searchParams.get('endpoint'):url.pathname;
 if(!/^\/api\/(state|revision|register|login|action|logout|media\/[\w-]+)$/.test(path))return fail(404,'Нет страницы');
 const chunks=[];
 for await(const part of req)chunks.push(Buffer.from(part));
 const raw=chunks.length?Buffer.concat(chunks):Buffer.from(JSON.stringify(req.body||{}));
 for(let n=0;n<4;n++){
 const {v,data}=await sync();
 const app=make(data);
 try{
 const changes=()=>app.db.prepare('select total_changes() n').get().n;
 const before=changes();
 await app.setup();
 let status,content;
 const headers={};
 await app.handle({url:path,method:req.method,headers:req.headers,socket:{encrypted:true},async *[Symbol.asyncIterator](){yield raw}},{
 setHeader(k,val){headers[k]=val},writeHead(s,h){status=s;Object.assign(headers,h);return this},end(b){content=b}
 });
 if(changes()!==before&&status<400){
 const replacement=app.dump();
 if(JSON.stringify(replacement).length>12000000)return fail(413,'Тестовое хранилище заполнено.');
 if(!await sync({expected:v,replacement}))continue;
 }
 res.writeHead(status,headers);return res.end(content);
 }finally{app.db.close()}
 }
 fail(409,'Данные изменились. Повтори действие.');
 }catch(e){console.error(e.name,e.message.slice(0,80));fail(503,'База временно недоступна.')}
};
