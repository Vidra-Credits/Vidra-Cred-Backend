import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {IDS} from "../scripts/demo";
import {sum,statement,creditLine,lateFee,cutListing,today,RuleError} from "../src/lib/finance";
// Each execution uses a separate database. The demo database is never cleared.
const url=new URL(process.env.DATABASE_URL!),admin=new pg.Pool({connectionString:url.toString()});
const dbName="vidracred_test_"+randomUUID().replaceAll("-","");
await admin.query(`CREATE DATABASE ${dbName}`);
url.pathname="/"+dbName;process.env.DATABASE_URL=url.toString();
const {pool,transaction}=await import("../src/lib/db");
const {migrate,seed}=await import("../scripts/setup");
const {actorFromRow,hashPassword,verifyPassword}=await import("../src/lib/security");
const {registerClient,createRequest,cancelRequest,resolveRequest,previewRequest,offerRequest,respondToOffer,publicStores}=await import("../src/lib/selfservice");
const {bootstrap,getQuote,loadCredits,registerCredit,registerPayment,saveEntity}=await import("../src/lib/service");
let business:ReturnType<typeof actorFromRow>,customer:ReturnType<typeof actorFromRow>,other:ReturnType<typeof actorFromRow>;
before(async()=>{await transaction(async db=>{await migrate(db);await seed(db);});
  const r=await pool.query("SELECT * FROM users");business=actorFromRow(r.rows.find(u=>u.id===IDS.business));customer=actorFromRow(r.rows.find(u=>u.id===IDS.customer));other=actorFromRow(r.rows.find(u=>u.id===IDS.otherBusiness));});
after(async()=>{await pool.end();await admin.query(`DROP DATABASE ${dbName}`);await admin.end();});
const input={storeId:IDS.store,clientId:IDS.jemsa,packageId:IDS.frascos,purchaseDate:"2026-07-08",months:1,grace:"S"};
const quoteInput=(actor:typeof customer,packageId=IDS.goteros,months=1)=>({
  storeId:actor.storeId!,clientId:actor.clientId!,packageId,purchaseDate:today(),months,grace:"S".repeat(months)
});
const requestInput=(packageId=IDS.goteros,months=1)=>({
  packageId,months,grace:"S".repeat(months),idempotencyKey:randomUUID(),previewFingerprint:"0".repeat(64)
});
async function quoted(actor:typeof customer,packageId=IDS.goteros,months=1) {
  const quote=await getQuote(pool,actor,quoteInput(actor,packageId,months));
  return {...requestInput(packageId,months),previewFingerprint:quote.fingerprint};
}
test("los datos semilla reproducen pagos y saldos del informe corregido",async()=>{
  const credits=await loadCredits(pool,IDS.store);assert.equal(credits.length,4);
  const expected=[[IDS.case1,"2027.12","0.00"],[IDS.case2,"4410.06","711.58"],[IDS.case3,"1155.81","382.71"]];
  for(const [id,paid,saldo] of expected){const s=statement(credits.find(c=>c.id===id)!,"2026-09-26");assert.equal(s.paid,paid);assert.equal(s.outstanding,saldo);}
  await transaction(async db=>{await migrate(db);await seed(db);});assert.equal((await loadCredits(pool,IDS.store)).length,4);
});
test("los hashes verifican contraseñas sin almacenar el texto",()=>{const h=hashPassword("Clave local válida");assert.notEqual(h,"Clave local válida");assert.equal(verifyPassword("Clave local válida",h),true);assert.equal(verifyPassword("incorrecta",h),false);});
test("permisos de tienda y consulta exclusiva del cliente",async()=>{
  await assert.rejects(()=>bootstrap(customer,IDS.otherStore),(e:unknown)=>e instanceof RuleError&&e.status===404);
  const portal=await bootstrap(customer);assert.equal(portal.clients.length,1);assert.ok(portal.credits.every(c=>c.clientId===IDS.carrillo));assert.ok(portal.packages.length>0&&portal.packages.every(p=>p.store_id===IDS.store&&p.active&&p.currency==="PEN"));assert.equal(portal.audit.length,0);
  const otherData=await bootstrap(other);assert.ok(otherData.clients.every(c=>c.store_id===IDS.otherStore));assert.equal(otherData.credits.length,0);
  await assert.rejects(()=>getQuote(pool,other,input),(e:unknown)=>e instanceof RuleError&&e.status===404);
  await assert.rejects(()=>getQuote(pool,customer,input),(e:unknown)=>e instanceof RuleError&&e.status===404);
  await assert.rejects(()=>registerPayment(customer,{creditId:IDS.case2,installmentNumber:10,paidDate:"2026-10-05",total:"718.22",reference:"No permitido",idempotencyKey:randomUUID()}));
});
test("caso 4: la línea disponible es 1700 y rechaza un paquete de 2000",async()=>{
  const credits=await loadCredits(pool,IDS.store,IDS.valdivia);assert.equal(creditLine("4000",credits,"2026-09-26").available,"1700.00");
  await assert.rejects(()=>getQuote(pool,business,{...input,clientId:IDS.valdivia,packageId:IDS.goteros,purchaseDate:"2026-09-26"}),/excede la línea/);
});
test("el servidor verifica plazo del cliente y coincidencia de monedas",async()=>{
  await assert.rejects(()=>getQuote(pool,business,{...input,clientId:IDS.brenma,months:5,grace:"SSSSSSSSSS"}),/plazo máximo/);
  await assert.rejects(()=>getQuote(pool,business,{...input,packageId:IDS.usdPackage}),/moneda/);
});
test("vista previa obligatoria, registro idempotente y dos compras simultáneas por la misma línea",async()=>{
  const q=await getQuote(pool,business,input);
  await assert.rejects(()=>registerCredit(business,{...input,idempotencyKey:randomUUID(),previewFingerprint:"0".repeat(64)}),/condiciones cambiaron/);
  // Línea de 3 000 y compras de 1 500: de tres registros simultáneos solo caben dos.
  const attempts=[0,1,2].map(()=>({...input,idempotencyKey:randomUUID(),previewFingerprint:q.fingerprint}));
  const results=await Promise.allSettled(attempts.map(a=>registerCredit(business,a)));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,2);assert.equal(results.filter(r=>r.status==="rejected").length,1);
  const winner=attempts[results.findIndex(r=>r.status==="fulfilled")];
  const again=await registerCredit(business,winner);assert.equal(again.replayed,true);
  const credits=await loadCredits(pool,IDS.store,IDS.jemsa);assert.equal(credits.length,2);
  assert.equal(creditLine("3000",credits,"2026-09-26").available,"0.00");
});
test("un cambio posterior del cliente, tienda o paquete no modifica el crédito pactado",async()=>{
  const c=(await loadCredits(pool,IDS.store,IDS.jemsa))[0],original=JSON.stringify(c.schedule);
  await saveEntity(business,"clients",{id:IDS.jemsa,storeId:IDS.store,name:"Jemsa Perú",document:"20600121171",phone:"",address:"",currency:"PEN",tea:"0.25",creditLimit:"3000",maxMonths:2,active:true});
  await saveEntity(business,"packages",{id:IDS.frascos,storeId:IDS.store,name:"Frascos editados",detail:"Nuevo contenido",currency:"PEN",amount:"1800",cashPrice:"1600",active:true});
  const fresh=(await loadCredits(pool,IDS.store,IDS.jemsa))[0];assert.equal(JSON.stringify(fresh.schedule),original);assert.equal(fresh.packageName,"Frascos de vidrio de 20 ml");
});
test("pagos: rechaza gracia, duplicados, pago incompleto y fechas inválidas; libera línea solo al cobrar",async()=>{
  const credits=await loadCredits(pool,IDS.store),c=credits.find(c=>c.id===IDS.case2)!,r=c.schedule.rows[9];
  const p={creditId:c.id,installmentNumber:10,paidDate:"2026-10-10",total:sum([r.payment,lateFee(r.payment,r.dueDate,"2026-10-10").amount]),reference:"TEST-001",idempotencyKey:randomUUID()};
  await assert.rejects(()=>registerPayment(business,{...p,total:"1.00"}),/pago completo/);
  await assert.rejects(()=>registerPayment(business,{...p,installmentNumber:1}),/gracia total/);
  await assert.rejects(()=>registerPayment(business,{...p,paidDate:"2026-10-01"}),/desde el vencimiento/);
  await assert.rejects(()=>registerPayment(business,{...p,paidDate:"2099-01-01"}),/posterior a hoy/);
  await assert.rejects(()=>registerPayment(other,p),/no disponible/);
  const result=await registerPayment(business,p);assert.ok(result.id);assert.equal((await registerPayment(business,p)).replayed,true);
  await assert.rejects(()=>registerPayment(business,{...p,idempotencyKey:randomUUID()}),/ya fue pagada/);
  const fresh=(await loadCredits(pool,IDS.store)).find(c=>c.id===IDS.case2)!;
  assert.equal(statement(fresh,"2026-10-09").outstanding,"711.58");assert.equal(statement(fresh,"2026-10-10").outstanding,"0.00");
  assert.equal(creditLine("5000",[fresh],"2026-10-10").available,"5000.00");
  assert.ok((await pool.query("SELECT 1 FROM audit WHERE action='REGISTRAR_PAGO'")).rowCount);
});
test("USD funciona sin mezclar importes y el pago puntual no genera mora",async()=>{
  const inputUsd={...input,clientId:IDS.usd,packageId:IDS.usdPackage};const q=await getQuote(pool,business,inputUsd);
  const {id}=await registerCredit(business,{...inputUsd,previewFingerprint:q.fingerprint,idempotencyKey:randomUUID()});
  const r=q.schedule.rows[0];await registerPayment(business,{creditId:id,installmentNumber:1,paidDate:r.dueDate,total:r.payment,reference:"USD-001",idempotencyKey:randomUUID()});
  const c=(await loadCredits(pool,IDS.store,IDS.usd))[0];assert.equal(c.currency,"USD");assert.equal(c.payments[0].lateFee,"0.00");
});

const signup={storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"999111222",email:"Ana@Correo.test",password:"clave-segura-1",currency:"PEN" as const};
test("autoservicio: registro crea cuenta pendiente, sin acceso a crédito y con aislamiento por tienda",async()=>{
  assert.ok((await publicStores()).stores.length>=2);
  const ana=await registerClient(signup);assert.equal(ana.role,"CLIENTE");assert.equal(ana.email,"ana@correo.test");
  const row=(await pool.query("SELECT * FROM clients WHERE id=$1",[ana.clientId])).rows[0];
  assert.equal(row.approval,"PENDIENTE");assert.equal(row.credit_limit,"1000.00");assert.equal(Number(row.tea),0.25);
  await assert.rejects(()=>registerClient(signup),/correo/);
  await assert.rejects(()=>registerClient({...signup,email:"otra@correo.test"}),/documento/);
  await assert.rejects(()=>registerClient({...signup,email:"x@correo.test",password:"corta"}));
  await assert.rejects(()=>registerClient({...signup,email:"y@correo.test",document:"123"}));
  await assert.rejects(()=>registerClient({...signup,email:"z@correo.test",storeId:randomUUID()}),/tienda/);
  const data=await bootstrap(ana);assert.equal(data.clients.length,1);assert.equal(data.credits.length,0);assert.ok(data.packages.every(p=>p.active&&p.currency==="PEN"));
  const req=requestInput(IDS.frascos);
  await assert.rejects(()=>createRequest(ana,req),/pendiente de aprobación/);
  await assert.rejects(()=>createRequest(business,req),/permiso/);
});
test("autoservicio: el cliente aprobado solicita, la tienda aprueba y el crédito nace con las condiciones fijadas",async()=>{
  const ana=actorFromRow((await pool.query("SELECT * FROM users WHERE email='ana@correo.test'")).rows[0]);
  const id=ana.clientId!;
  await saveEntity(business,"clients",{id,storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"",address:"",currency:"PEN",tea:"0.18",creditLimit:"3000",maxMonths:3,active:true,approval:"APROBADO"});
  const quote=await getQuote(pool,ana,{storeId:IDS.store,clientId:id,packageId:IDS.frascos,purchaseDate:"2026-01-01",months:2,grace:"SS"});
  assert.equal(quote.schedule.rows.length,2);
  await assert.rejects(()=>getQuote(pool,ana,{storeId:IDS.store,clientId:IDS.nutra,packageId:IDS.frascos,purchaseDate:"2026-10-01",months:1,grace:"SS"}),(e:unknown)=>e instanceof RuleError&&e.status===404);
  await assert.rejects(()=>createRequest(ana,requestInput(IDS.frascos,5)),/plazo máximo/);
  await assert.rejects(()=>createRequest(ana,requestInput(IDS.usdPackage)),/moneda/);
  await assert.rejects(()=>createRequest(ana,requestInput(IDS.otherPackage)),/no disponible/);
  const req=await quoted(ana,IDS.frascos);
  const first=await createRequest(ana,req);assert.equal(first.replayed,false);assert.equal((await createRequest(ana,req)).replayed,true);
  await assert.rejects(()=>createRequest(ana,{...req,months:2,grace:"SSSS"}),/otra solicitud/);
  assert.equal((await bootstrap(ana)).requests.length,1);
  assert.equal((await bootstrap(other)).requests.length,0);
  await assert.rejects(()=>resolveRequest(other,{id:first.id,action:"aprobar"}),/no disponible/);
  await assert.rejects(()=>resolveRequest(ana,{id:first.id,action:"aprobar"}),/permiso/);
  await assert.rejects(()=>resolveRequest(business,{id:first.id,action:"rechazar"}),/motivo/);
  const done=await resolveRequest(business,{id:first.id,action:"aprobar"});assert.ok(done.creditId);
  await assert.rejects(()=>resolveRequest(business,{id:first.id,action:"aprobar"}),/ya fue atendida/);
  const credits=await loadCredits(pool,IDS.store,id);assert.equal(credits.length,1);assert.equal(credits[0].schedule.input.tea,"0.180000000000");
  assert.equal((await pool.query("SELECT status FROM purchase_requests WHERE id=$1",[first.id])).rows[0].status,"APROBADA");
  assert.ok((await bootstrap(ana)).credits.every(c=>c.clientId===id));
  // Cancelar y rechazar
  await saveEntity(business,"clients",{id,storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"",address:"",currency:"PEN",tea:"0.18",creditLimit:"6000",maxMonths:3,active:true});
  const second=await createRequest(ana,await quoted(ana));
  await cancelRequest(ana,{id:second.id});assert.equal((await cancelRequest(ana,{id:second.id})).replayed,true);
  await assert.rejects(()=>cancelRequest(customer,{id:second.id}),/no disponible/);
  const third=await createRequest(ana,await quoted(ana));
  await resolveRequest(business,{id:third.id,action:"rechazar",note:"Documentación incompleta"});
  assert.equal((await bootstrap(ana)).requests.find(r=>r.id===third.id)!.note,"Documentación incompleta");
});
test("autoservicio: la solicitud falla si la línea no alcanza y el límite de pendientes se respeta",async()=>{
  const ana=actorFromRow((await pool.query("SELECT * FROM users WHERE email='ana@correo.test'")).rows[0]);
  await saveEntity(business,"clients",{id:ana.clientId,storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"",address:"",currency:"PEN",tea:"0.18",creditLimit:"1000",maxMonths:3,active:true});
  await assert.rejects(()=>createRequest(ana,requestInput()),/excede la línea/);
  await saveEntity(business,"clients",{id:ana.clientId,storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"",address:"",currency:"PEN",tea:"0.18",creditLimit:"50000",maxMonths:3,active:true,approval:"RECHAZADO",approvalNote:"Revisión"});
  await assert.rejects(()=>createRequest(ana,requestInput()),/no aprobó/);
  await saveEntity(business,"clients",{id:ana.clientId,storeId:IDS.store,name:"Ana Torres Quispe",document:"45678912",phone:"",address:"",currency:"PEN",tea:"0.18",creditLimit:"50000",maxMonths:3,active:true,approval:"APROBADO"});
  for(let i=0;i<3;i++)await createRequest(ana,await quoted(ana));
  await assert.rejects(()=>createRequest(ana,requestInput()),/solicitudes en espera/);
});

const newClient=(over:Record<string,unknown>)=>({storeId:IDS.store,name:"Cliente de prueba",document:"20512345678",phone:"",address:"",currency:"PEN",tea:"0.20",creditLimit:"20000",maxMonths:5,active:true,...over});
test("el servidor guarda las tasas efectivas pactadas con su precisión y valida el rango",async()=>{
  const tea="0.195618123456",moraTea="0.293412654321";
  await assert.rejects(()=>saveEntity(business,"clients",newClient({tea:"0.26"})),/Valor permitido/);
  const {id}=await saveEntity(business,"clients",newClient({tea,moraTea}));
  const row=(await bootstrap(business)).clients.find(c=>c.id===id)!;
  assert.equal(row.tea,tea);assert.equal(row.mora_tea,moraTea);
  await saveEntity(business,"clients",newClient({id,tea:"0.2"}));
  const updated=(await bootstrap(business)).clients.find(c=>c.id===id)!;
  assert.equal(updated.tea,"0.200000000000");assert.equal(updated.mora_tea,moraTea);
});
test("corte y pago por cliente: usa los pactados, hereda los de la tienda si faltan y exige ambos",async()=>{
  await assert.rejects(()=>saveEntity(business,"clients",newClient({document:"20512345679",cutDay:10})),/corte y el de pago/);
  const mine=await saveEntity(business,"clients",newClient({document:"20512345680",name:"Corte Diez SAC",cutDay:10,payDay:20}));
  const hereda=await saveEntity(business,"clients",newClient({document:"20512345681",name:"Corte Tienda SAC"}));
  const base={storeId:IDS.store,packageId:IDS.frascos,purchaseDate:"2026-08-02",months:1,grace:"S"};
  const own=await getQuote(pool,business,{...base,clientId:mine.id});
  assert.equal(own.schedule.input.cutDay,10);assert.equal(own.schedule.input.payDay,20);assert.equal(own.schedule.cutDate,"2026-08-10");assert.equal(own.schedule.baseDate,"2026-08-20");
  const shop=await getQuote(pool,business,{...base,clientId:hereda.id});
  assert.equal(shop.schedule.input.cutDay,25);assert.equal(shop.schedule.input.payDay,5);assert.equal(shop.schedule.cutDate,"2026-08-25");
  await registerCredit(business,{...base,clientId:mine.id,idempotencyKey:randomUUID(),previewFingerprint:own.fingerprint});
  await registerCredit(business,{...base,clientId:hereda.id,idempotencyKey:randomUUID(),previewFingerprint:shop.fingerprint});
  const credits=await loadCredits(pool,IDS.store);
  const diez=cutListing(credits,"2026-09-10",10,"2026-10-31"),veinticinco=cutListing(credits,"2026-09-25",25,"2026-10-31");
  assert.ok(diez.rows.length>0&&diez.rows.every(r=>r.clientId===mine.id));
  assert.ok(veinticinco.rows.length>0&&veinticinco.rows.every(r=>r.clientId!==mine.id));
});
test("la venta exige una TEA uniforme y registra el cronograma recalculado",async()=>{
  const client=newClient({document:"20512345682",name:"TEA uniforme SAC"});
  const {id:clientId}=await saveEntity(business,"clients",client);
  const base={storeId:IDS.store,clientId,packageId:IDS.frascos,purchaseDate:"2026-07-08",months:3,grace:"SSS"};
  const before=await getQuote(pool,business,base);
  await saveEntity(business,"clients",{...client,id:clientId,tea:"0.18"});
  const quote=await getQuote(pool,business,base);
  assert.notEqual(quote.fingerprint,before.fingerprint);
  const key=randomUUID(),reg={...base,previewFingerprint:quote.fingerprint,idempotencyKey:key};
  const first=await registerCredit(business,reg);
  assert.equal(first.replayed,false);
  assert.equal((await registerCredit(business,reg)).replayed,true);
  const teas=(await pool.query("SELECT tea FROM installments WHERE credit_id=$1 ORDER BY number",[first.id])).rows.map(row=>Number(row.tea));
  assert.deepEqual(teas,[0.18,0.18,0.18]);
  const credit=(await loadCredits(pool,IDS.store,clientId))[0];
  assert.deepEqual(credit.schedule.rows,quote.schedule.rows);
  assert.equal(new Set(credit.schedule.rows.map(r=>r.payment)).size,1);
  assert.equal(credit.schedule.rows[0].opening,credit.schedule.input.amount);
});
test("producto completo: precio contado, unidad y marca; el crédito se guarda sin interés previo y con cuotas iguales",async()=>{
  const pack={storeId:IDS.store,name:"Caja de vasos",detail:"Vasos de 10 oz",currency:"PEN",amount:"2000",active:true,brand:"Vidra Plastic",unit:"Caja"};
  await assert.rejects(()=>saveEntity(business,"packages",{...pack,cashPrice:"2100"}),/debe ser menor/);
  await assert.rejects(()=>saveEntity(business,"packages",{...pack,cashPrice:"2000"}),/debe ser menor/);
  await assert.rejects(()=>saveEntity(business,"packages",{...pack,cashPrice:"1800",unit:""}),/unidad/);
  await assert.rejects(()=>saveEntity(business,"packages",{...pack,cashPrice:"1800",saleMode:"UNICO"}),/saleMode/);
  const saved=await saveEntity(business,"packages",{...pack,cashPrice:"1800"});
  const all=(await bootstrap(business)).packages;
  const u=all.find(p=>p.id===saved.id)!;assert.equal(u.brand,"Vidra Plastic");assert.equal(u.unit,"Caja");assert.equal(u.cash_price,"1800.00");assert.ok(!("sale_mode" in u));
  assert.equal(all.find(p=>p.id===IDS.frascos)!.cash_price,"1600.00");
  const {id:clientId}=await saveEntity(business,"clients",newClient({document:"20512345683",name:"Cuotas Iguales SAC"}));
  const base={storeId:IDS.store,clientId,packageId:saved.id,purchaseDate:"2026-07-08",months:3,grace:"SSS",frequency:"MENSUAL" as const};
  const q=await getQuote(pool,business,base);
  assert.deepEqual(q.schedule.rows.map(r=>r.payment),["687.18","687.18","687.18"]);
  assert.deepEqual(q.schedule.rows.map(r=>r.interest),["30.62","20.57","10.35"]);
  const {id}=await registerCredit(business,{...base,idempotencyKey:randomUUID(),previewFingerprint:q.fingerprint});
  const columns=(await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='credits'")).rows.map(r=>r.column_name);
  for(const gone of ["mode","rate_steps","initial_balance","initial_interest"])assert.ok(!columns.includes(gone),gone);
  const rows=(await pool.query("SELECT opening,interest,payment FROM installments WHERE credit_id=$1 ORDER BY number",[id])).rows;
  assert.deepEqual(rows.map(r=>[r.opening,r.interest,r.payment]),[["2000.00","30.62","687.18"],["1343.44","20.57","687.18"],["676.83","10.35","687.18"]]);
  assert.equal(q.schedule.rows[0].dueDate,"2026-09-05");
  const fee=lateFee("687.18","2026-09-05","2026-09-15");assert.ok(Number(fee.amount)>0);
  await assert.rejects(()=>registerPayment(business,{creditId:id,installmentNumber:1,paidDate:"2026-09-15",total:"687.18",reference:"Cuota-0",idempotencyKey:randomUUID()}),/pago completo/);
  await registerPayment(business,{creditId:id,installmentNumber:1,paidDate:"2026-09-15",total:sum(["687.18",fee.amount]),reference:"Cuota-1",idempotencyKey:randomUUID()});
  const credit=(await loadCredits(pool,IDS.store,clientId)).find(c=>c.id===id)!;
  assert.equal(statement(credit,"2026-09-15").outstanding,"1343.44");assert.equal(credit.payments[0].lateFee,fee.amount);
});


test("el contrato mensual conserva la TEA moratoria pactada y el cálculo del pago",async()=>{
  await assert.rejects(()=>saveEntity(business,"clients",newClient({document:"20512345901",moraTea:"0.12"})),/igual o mayor/);
  await assert.rejects(()=>saveEntity(business,"clients",newClient({document:"20512345901",moraTea:"2.01"})),/Valor permitido/);
  const mora="0.293333333333";
  const person=await saveEntity(business,"clients",newClient({document:"20512345901",name:"Cliente mensual",cutDay:20,payDay:26,moraTea:mora}));
  const input={storeId:IDS.store,clientId:person.id,packageId:IDS.goteros,purchaseDate:"2026-06-15",months:3,grace:"SSS",frequency:"MENSUAL" as const};
  const q=await getQuote(pool,business,input);
  assert.deepEqual(q.schedule.rows.map(r=>r.dueDate),["2026-07-26","2026-08-26","2026-09-26"]);
  assert.equal(q.schedule.input.mora,Number(mora).toString());
  const key=randomUUID(),saved=await registerCredit(business,{...input,idempotencyKey:key,previewFingerprint:q.fingerprint});
  assert.equal((await registerCredit(business,{...input,idempotencyKey:key,previewFingerprint:q.fingerprint})).replayed,true);
  await assert.rejects(()=>registerCredit(business,{...input,frequency:"QUINCENAL",grace:"SSSSSS",idempotencyKey:key,previewFingerprint:q.fingerprint}),/clave ya/);
  const row=q.schedule.rows[0],fee=lateFee(row.payment,row.dueDate,"2026-08-05",mora);
  await registerPayment(business,{creditId:saved.id,installmentNumber:1,paidDate:"2026-08-05",total:sum([row.payment,fee.amount]),reference:"Mensual pactado",idempotencyKey:randomUUID()});
  await saveEntity(business,"clients",newClient({id:person.id,document:"20512345901",moraTea:"0.35"}));
  const real=(await loadCredits(pool,IDS.store,person.id))[0];
  assert.equal(real.schedule.input.frequency,"MENSUAL");assert.equal(real.payments[0].lateFee,fee.amount);
  const statementRow=statement(real,"2026-08-05").rows[0];assert.equal(statementRow.totalPaid,sum([statementRow.payment,statementRow.lateFee]));
  assert.equal(real.schedule.rows.at(-1)!.closing,"0.00");
  assert.equal((await loadCredits(pool,IDS.store,IDS.nutra)).find(c=>c.id===IDS.case1)!.schedule.rows.length,2);
});

test("solicitud mensual conserva su frecuencia hasta la aprobación",async()=>{
  const actor=await registerClient({storeId:IDS.store,name:"Cliente mensual web",document:"49567801",email:"mensual@correo.test",password:"clave-segura-1",currency:"PEN"});
  await saveEntity(business,"clients",newClient({id:actor.clientId,document:"49567801",name:"Cliente mensual web",approval:"APROBADO"}));
  const req=await createRequest(actor,await quoted(actor,IDS.goteros,3));
  await resolveRequest(business,{id:req.id,action:"aprobar"});
  const credit=(await loadCredits(pool,IDS.store,actor.clientId!))[0];
  assert.equal(credit.schedule.input.frequency,"MENSUAL");assert.equal(credit.schedule.rows.length,3);
});

test("cliente y tienda negocian la gracia por cuota y solo se emite el cronograma aceptado",async()=>{
  const actor=await registerClient({storeId:IDS.store,name:"Cliente gracia mensual",document:"49567802",email:"gracia@correo.test",password:"clave-segura-1",currency:"PEN"});
  const account=newClient({id:actor.clientId,document:"49567802",name:"Cliente gracia mensual",approval:"APROBADO"});
  await saveEntity(business,"clients",account);
  const input={...quoteInput(actor,IDS.frascos,3),grace:"TPS"};
  const original=await getQuote(pool,actor,input);
  const request={...requestInput(IDS.frascos,3),grace:input.grace,previewFingerprint:original.fingerprint};
  const {id}=await createRequest(actor,request);
  await assert.rejects(()=>previewRequest(other,id,{grace:"PSS"}),{status:404});
  await assert.rejects(()=>previewRequest(business,id,{grace:"STS"}),{field:"grace"});
  const proposed=await previewRequest(business,id,{grace:"PSS"});
  const offer={id,grace:"PSS",previewFingerprint:proposed.fingerprint};
  await assert.rejects(()=>offerRequest(business,{...offer,previewFingerprint:original.fingerprint}),{status:409});
  await offerRequest(business,offer);
  assert.equal((await offerRequest(business,offer)).replayed,true);
  assert.equal((await createRequest(actor,request)).id,id);

  const data=await bootstrap(actor);
  const stored=data.requests.find(row=>row.id===id)!;
  assert.equal(stored.status,"CONTRAOFERTA");
  assert.equal(data.credits.length,0);
  assert.deepEqual(stored.quote_snapshot.schedule,original.schedule);
  assert.deepEqual(stored.counteroffer_snapshot.schedule,proposed.schedule);
  await assert.rejects(()=>resolveRequest(business,{id,action:"aprobar"}),{status:409});
  const reply={id,action:"aceptar",previewFingerprint:stored.counteroffer_fingerprint,idempotencyKey:randomUUID()};
  await assert.rejects(()=>respondToOffer(business,reply),{status:403});
  await assert.rejects(()=>respondToOffer(customer,reply),{status:404});
  await assert.rejects(()=>respondToOffer(actor,{...reply,previewFingerprint:original.fingerprint}),{status:409});
  const [done,retry]=await Promise.all([respondToOffer(actor,reply),respondToOffer(actor,reply)]);
  assert.equal(done.creditId,retry.creditId);
  const approved=await bootstrap(actor);
  assert.equal(approved.credits.length,1);
  assert.equal(approved.credits[0].id,done.creditId);
  assert.deepEqual(approved.credits[0].schedule,proposed.schedule);
  assert.equal(approved.requests.find(row=>row.id===id)?.status,"APROBADA");

  const next=await createRequest(actor,await quoted(actor,IDS.frascos,2));
  const freshOffer=await previewRequest(business,next.id,{grace:"TS"});
  await offerRequest(business,{id:next.id,grace:"TS",previewFingerprint:freshOffer.fingerprint});
  await saveEntity(business,"clients",{...account,tea:"0.23"});
  const nextReply={id:next.id,previewFingerprint:freshOffer.fingerprint,idempotencyKey:randomUUID()};
  await assert.rejects(()=>respondToOffer(actor,{...nextReply,action:"aceptar"}),/Cambió la tasa/);
  await respondToOffer(actor,{...nextReply,action:"rechazar"});
  const rejected=await bootstrap(actor);
  assert.equal(rejected.requests.find(row=>row.id===next.id)?.status,"CANCELADA");
  assert.equal(rejected.credits.length,1);
});

test("la tienda puede registrar directamente una venta quincenal",async()=>{
  const person=await saveEntity(business,"clients",newClient({document:"20512345902",cutDay:20,payDay:26}));
  const input={storeId:IDS.store,clientId:person.id,packageId:IDS.goteros,purchaseDate:"2026-06-15",months:3,grace:"TPSSSS",frequency:"QUINCENAL" as const};
  const {fingerprint,schedule}=await getQuote(pool,business,input);
  assert.deepEqual(schedule.rows.map(row=>row.dueDate),["2026-07-11","2026-07-26","2026-08-11","2026-08-26","2026-09-11","2026-09-26"]);
  const {id}=await registerCredit(business,{...input,previewFingerprint:fingerprint,idempotencyKey:randomUUID()});
  assert.deepEqual((await loadCredits(pool,IDS.store,person.id)).find(credit=>credit.id===id)?.schedule,schedule);
});

test("cotización: huella obligatoria, rechazo de cambios y reintentos de la misma aprobación",async()=>{
  const customerInput=()=>quoted(customer,IDS.goteros,2);
  const product={id:IDS.goteros,storeId:IDS.store,name:"Goteros ámbar de 50 ml",detail:"Producto de prueba",
    currency:"PEN",amount:"2100",cashPrice:"1850",active:true};
  const before=await customerInput();
  await saveEntity(business,"packages",product);
  await assert.rejects(()=>createRequest(customer,before),/Vuelva a cotizar/);
  const payload=await customerInput();
  const [request,retry]=await Promise.all([createRequest(customer,payload),createRequest(customer,payload)]);
  assert.equal(request.id,retry.id);
  const storeBefore=(await bootstrap(business)).requests.find(r=>r.id===request.id)!;
  await saveEntity(business,"packages",{...product,amount:"2200"});
  await assert.rejects(()=>resolveRequest(business,{id:request.id,action:"aprobar"}),/Cambió el precio/);
  const pending=(await bootstrap(customer)).requests.find(r=>r.id===request.id)!;
  assert.equal(pending.status,"PENDIENTE");assert.equal(pending.amount,"2100.00");
  assert.match(pending.review_issue,/cancelar y volver a cotizar/);
  assert.deepEqual(pending.quote_snapshot,storeBefore.quote_snapshot);
  await cancelRequest(customer,{id:request.id});
  const newRequest=await createRequest(customer,await customerInput());
  const approval={id:newRequest.id,action:"aprobar",idempotencyKey:randomUUID()};
  const done=await resolveRequest(business,approval);
  assert.equal((await resolveRequest(business,approval)).creditId,done.creditId);
  assert.ok((await bootstrap(customer)).credits.some(c=>c.id===done.creditId&&c.schedule.input.amount==="2200.00"));
});

test("solicitud anterior a la migración exige una vista previa y respeta su frecuencia",async()=>{
  const id=randomUUID();
  await pool.query(`INSERT INTO purchase_requests(id,store_id,client_id,package_id,purchase_date,months,grace,frequency,idempotency_key)
    VALUES($1,$2,$3,$4,$5,1,'SS','QUINCENAL',$6)`,
    [id,IDS.store,IDS.carrillo,IDS.frascos,today(),randomUUID()]);
  await assert.rejects(()=>resolveRequest(business,{id,action:"aprobar"}),/vista previa vigente/);
  const q=await previewRequest(business,id);
  assert.equal(q.schedule.input.frequency,"QUINCENAL");
  const done=await resolveRequest(business,{id,action:"aprobar",previewFingerprint:q.fingerprint});
  assert.ok((await loadCredits(pool,IDS.store,IDS.carrillo)).some(c=>c.id===done.creditId&&c.schedule.rows.length===2));
});
