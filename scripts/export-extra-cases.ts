import {writeFile,mkdir} from "node:fs/promises";
import {scenario,type CreditInput} from "../src/lib/finance";
// Casos adicionales para el informe y la exposición. Se calculan con el mismo motor que el sistema (sin base de datos).
const base:CreditInput={amount:"2000",currency:"PEN",tea:"0.20",purchaseDate:"2026-07-08",months:1,cutDay:25,payDay:5,grace:"SS"};
const caso2:CreditInput={...base,amount:"4800",tea:"0.25",purchaseDate:"2026-03-28",months:5,grace:"TPPSSSSSSS"};
const mora="0.35";
const delays=(n:number,late:Record<number,number>)=>Array.from({length:n},(_,k)=>late[k]??0);
const cases=[
  {id:"A",title:"Caso 2 recalculado con una TEA de 18 %",note:"Compra de 4 800 a cinco meses con gracia TPPSSSSSSS. La TEA de 18 % rige desde la compra. Se mantienen los atrasos de 5 y 12 días en las cuotas 5 y 7.",result:scenario({...caso2,tea:"0.18"},delays(10,{4:5,6:12}),mora)},
  {id:"B",title:"Caso 1 como pago único",note:"Compra de 2 000 con TEA de 20 % pagada de una sola vez en la fecha de pago (05/08/2026). El interés cubre los 28 días entre la compra y esa fecha. Se paga 10 días tarde.",result:scenario({...base,months:0,grace:"",mode:"UNICO"},[10],mora)}
];
await mkdir("docs",{recursive:true});
await writeFile("docs/casos-adicionales.json",JSON.stringify({moraTea:mora,cases},null,2));
for(const c of cases)console.log(c.id,c.title,"| cuota",c.result.schedule.ordinaryPayment,"| interés",c.result.totals.interest,"| mora",c.result.totals.lateFee,"| total",c.result.totals.totalPaid);
