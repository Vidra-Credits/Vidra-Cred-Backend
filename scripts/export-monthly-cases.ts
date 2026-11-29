import {writeFile,mkdir} from "node:fs/promises";
import {scenario,today,type CreditInput} from "../src/lib/finance";
import {sandbox} from "../src/lib/sandbox";
const base:CreditInput={
  amount:"2000",currency:"PEN",tea:"0.20",purchaseDate:"2026-09-15",
  months:3,cutDay:20,payDay:26,grace:"SSS",frequency:"MENSUAL"
};
const delays=[0,10,0];
const cases=[
 {id:"M1",title:"Crédito mensual sin gracia",purpose:"Calendario del enunciado: el cronograma empieza con el monto y hay tres cuotas iguales.",result:sandbox(base,delays,"0.35")},
 {id:"M2",title:"Crédito mensual con gracia total",purpose:"TSS capitaliza el interés del primer mes.",result:scenario({...base,grace:"TSS"},delays,"0.35")},
 {id:"M3",title:"Crédito mensual con gracia parcial",purpose:"PSS paga el interés del primer mes y amortiza en los otros dos.",result:scenario({...base,grace:"PSS"},delays,"0.35")},
 {id:"M5",title:"Recalcular con una TEA de 18 %",purpose:"La TEA de 18 % se aplica a todo el cronograma.",result:scenario({...base,tea:"0.18"},delays,"0.35")},
 {id:"S1",title:"Simulador con cuota modificada",purpose:"La primera cuota base se fija en 800. Disminuye el saldo y se recalculan las cuotas restantes.",edit:{row:1,field:"payment",value:"800"},result:sandbox(base,delays,"0.35",{0:{driver:"payment",value:"800"}})}
];
// Referencia independiente: cuota francesa con Math.pow sobre el monto y la TEM a siete decimales.
const referenceI=Number((Math.pow(1.2,1/12)-1).toFixed(7));
const referencePayment=(2000*referenceI/(1-Math.pow(1+referenceI,-3))).toFixed(2);
const m1=cases[0].result.rows;
const independent={
  method:"Referencia independiente con Math.pow, TEM efectiva a siete decimales en fracción e importes a céntimos. Sin interés antes del primer periodo.",
  M1:{opening:"2000.00",periodicRate:referenceI.toFixed(7),payment:referencePayment,lastInterest:(Number(referencePayment)-Number(m1[2].opening)).toFixed(2)}
};
if(m1.some(r=>r.payment!==independent.M1.payment)||m1[0].opening!==independent.M1.opening||m1[2].interest!==independent.M1.lastInterest||m1[2].closing!=="0.00")
  throw new Error("Los resultados de M1 no concilian con la referencia independiente.");
await mkdir("docs",{recursive:true});
await writeFile("docs/casos-mensuales.json",JSON.stringify({generatedAt:today(),currency:"PEN",baseDays:360,periodDays:30,independent,cases},null,2));
const header=["Caso","N","Vencimiento","PG","TEA","TEM","Saldo inicial","Interés","Cuota base","Amortización","Saldo final","Pago simulado","Días mora","Mora","Cuota total"];
const rows=cases.flatMap(c=>c.result.rows.map(r=>[c.id,r.number,r.dueDate,r.grace,r.tea??"",r.teq??"",r.opening,r.interest,r.payment,r.principal,r.closing,r.paidDate??"",r.daysLate,r.lateFee,r.total]));
await writeFile("docs/casos-mensuales.csv","﻿"+[header,...rows].map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(";")).join("\r\n"));
for(const c of cases)console.log(c.id,"cuota",c.result.schedule.ordinaryPayment,"interés",c.result.totals.interest,"mora",c.result.totals.lateFee,"total",c.result.totals.totalPaid);
