"use client";

import {useState} from "react";
import {ArrowLeft,Download,RotateCcw} from "lucide-react";
import {D,MAX_DELAY_DAYS,EXPLORE_LIMITS,RuleError,periodLabel,periodsPerMonth,type CreditInput,type Frequency} from "@/lib/finance";
import {sandbox,type SandboxEdits} from "@/lib/sandbox";
import {editRow,SandboxTable,type RowField,type RowIssue} from "./sandbox-table";
import {Brand,csvDownload,date,errorMessage,Field,fmt,Notice,PageTitle,type ApiError} from "./ui";
import {Values} from "./credit-views";

type Settings={
  amount:string;tea:string;mora:string;
  purchaseDate:string;months:number;cutDay:string;payDay:string;frequency:Frequency;
};
const initialSettings:Settings={
  amount:"",tea:"",mora:"",
  purchaseDate:"",months:1,cutDay:"",payDay:"",
  frequency:"MENSUAL"
};
const exploreLimits={...EXPLORE_LIMITS,teaMin:"0"};
const delaysFor=(edits:Record<number,number>,length:number)=>Array.from({length},(_,i)=>edits[i]??0);
const readDay=(value:string)=>/^\d{1,2}$/.test(value.trim())?Number(value):NaN;
function pct(value:string,field:"tea"|"mora",maximum:number) {
  const normalized=value.trim().replace(",",".");
  if(!/^\d+(\.\d{1,10})?$/.test(normalized))throw new RuleError("Escriba un porcentaje válido.",field);
  const percent=new D(normalized);
  if(percent.gt(maximum))throw new RuleError(`Ingrese una tasa entre 0 % y ${maximum} %.`,field);
  return percent.div(100).toFixed(12);
}
function calculate(settings:Settings,delayEdits:Record<number,number>,edits:SandboxEdits) {
  const length=settings.months*periodsPerMonth(settings.frequency);
  const input:CreditInput={
    amount:settings.amount.trim(),currency:"PEN",tea:pct(settings.tea,"tea",100),
    purchaseDate:settings.purchaseDate,cutDay:readDay(settings.cutDay),payDay:readDay(settings.payDay),
    months:settings.months,frequency:settings.frequency,grace:"S".repeat(length),mode:"CUOTAS"
  };
  return sandbox(input,delaysFor(delayEdits,length),pct(settings.mora,"mora",200),edits,exploreLimits);
}

export function Simulator({guest=false}:{guest?:boolean}) {
  const [settings,setSettings]=useState(initialSettings);
  const [delayEdits,setDelayEdits]=useState<Record<number,number>>({});
  const [edits,setEdits]=useState<SandboxEdits>({}),[revision,setRevision]=useState(0);
  const [result,setResult]=useState<ReturnType<typeof calculate>|null>(null);
  const [error,setError]=useState<ApiError|null>(null),[issue,setIssue]=useState<RowIssue|null>(null);
  const schedule=result?.schedule;
  const hasEdits=Object.keys(edits).length>0||Object.keys(delayEdits).length>0;

  function change(next:Settings,reset=false) {
    const nextEdits=reset?{}:edits,nextDelayEdits=reset?{}:delayEdits;
    setSettings(next);setIssue(null);
    if(reset){setEdits(nextEdits);setDelayEdits(nextDelayEdits);setRevision(r=>r+1);}
    if([next.amount,next.tea,next.mora,next.purchaseDate,next.cutDay,next.payDay].some(value=>!value.trim())) {
      setResult(null);setError(null);
      return;
    }
    try {setResult(calculate(next,nextDelayEdits,nextEdits));setError(null);}
    catch(e){const err=errorMessage(e);setError(err.field==="date"?{...err,field:"purchaseDate"}:err);}
  }
  function commit(index:number,field:RowField,value:string) {
    const next={...edits},nextDelays={...delayEdits};
    try {
      if(field==="delay") {
        if(!/^\d{1,3}$/.test(value)||Number(value)>MAX_DELAY_DAYS)throw new RuleError(`Use un entero de 0 a ${MAX_DELAY_DAYS} días.`);
        nextDelays[index]=Number(value);next[index]={...next[index]};delete next[index].paidDate;
      } else {
        if(!value)throw new RuleError("Ingrese un valor o restablezca la fila.");
        next[index]=editRow(next,index,field,value);
      }
      setResult(calculate(settings,nextDelays,next));
      setEdits(next);setDelayEdits(nextDelays);setIssue(null);
      return true;
    } catch(e) {
      setIssue({index,field,message:errorMessage(e).error});
      return false;
    }
  }
  function resetRow(index:number) {
    const next={...edits},nextDelays={...delayEdits};
    delete next[index];delete nextDelays[index];
    try {
      setResult(calculate(settings,nextDelays,next));
      setEdits(next);setDelayEdits(nextDelays);setIssue(null);
    } catch(e) {setIssue({index,field:"grace",message:errorMessage(e).error});}
  }
  const back=guest?"/":"/?vista=tiendas";
  function exportScenario() {
    if(!result)return;
    const {currency,frequency}=result.schedule.input,period=periodLabel(frequency);
    csvDownload("vidracred-simulacion.csv",["Cuota","Vencimiento","Gracia","TEA",period,"Moneda","Saldo inicial","Interés","Cuota base","Capital","Saldo final","Fecha de pago","Días de atraso","Mora","Cuota total"],
      result.rows.map(r=>[r.number,r.dueDate,r.grace,r.tea??"",r.teq??"",currency,r.opening,r.interest,r.payment,r.principal,r.closing,r.paidDate??"",r.daysLate,r.lateFee,r.total]));
  }
  return <div className="simulator-shell">
    <header className="app-bar"><Brand href={back}/><a className="secondary link-button" href={back}><ArrowLeft size={16}/> {guest?"Volver a Inicio":"Volver a Tiendas"}</a></header>
    <main className="simulator-main">
      <PageTitle title="Simulador"/>
      <section className="card simulator-card">
        <div className="card-head"><div className="simulator-summary"><h2>Cronograma editable</h2>
          {schedule&&<p>{schedule.rows.length} {schedule.rows.length===1?"cuota":"cuotas"} · {schedule.input.frequency==="MENSUAL"?"Mensual":"Quincenal"} · Base {date(schedule.baseDate)}</p>}
          </div>
          {(result||hasEdits)&&<div className="row-actions">
            <button className="text-button" onClick={()=>change(settings,true)}><RotateCcw size={15}/> Restablecer filas</button>
            {result&&<button className="secondary" disabled={!!error||!!issue} onClick={exportScenario}><Download size={16}/> CSV</button>}
          </div>}
        </div>
        <div className="simulator-settings">
          <div className="settings-fields">
            <Field label="Monto (S/)" error={error}><input name="amount" inputMode="numeric" placeholder="100–1 000 000" value={settings.amount} onChange={e=>change({...settings,amount:e.target.value})}/></Field>
            <Field label="TEA compensatoria (%)" error={error}><input name="tea" inputMode="decimal" placeholder="0–100" value={settings.tea} onChange={e=>change({...settings,tea:e.target.value})}/></Field>
            <Field label="TEA moratoria (%)" error={error}><input name="mora" inputMode="decimal" placeholder="Hasta 200" value={settings.mora} onChange={e=>change({...settings,mora:e.target.value})}/></Field>
            <Field label="Fecha de compra" error={error}><input name="purchaseDate" type="date" value={settings.purchaseDate} onChange={e=>change({...settings,purchaseDate:e.target.value})}/></Field>
            <Field label="Día de corte" error={error}><input name="cutDay" inputMode="numeric" placeholder="1–31" value={settings.cutDay} onChange={e=>change({...settings,cutDay:e.target.value})}/></Field>
            <Field label="Día de pago" error={error}><input name="payDay" inputMode="numeric" placeholder="1–30" value={settings.payDay} onChange={e=>change({...settings,payDay:e.target.value})}/></Field>
            <Field label="Plazo" error={error}><select name="months" value={settings.months} onChange={e=>change({...settings,months:Number(e.target.value)},true)}>
              {Array.from({length:exploreLimits.maxMonths},(_,k)=><option key={k} value={k+1}>{k+1} {k===0?"mes":"meses"}</option>)}
            </select></Field>
            <Field label="Frecuencia"><select value={settings.frequency} onChange={e=>change({...settings,frequency:e.target.value as Frequency},true)}>
              <option value="MENSUAL">Mensual</option><option value="QUINCENAL">Quincenal</option>
            </select></Field>
          </div>
          <Notice error={error}/>
          {result&&(error||issue)&&<p role="status" className="reference-status">Se muestra el último resultado válido.</p>}
        </div>
        {result&&schedule?<>
          <SandboxTable key={revision} result={result} edits={edits} adjustedDelays={delayEdits} issue={issue}
            onCommit={commit} onDiscard={()=>setIssue(null)} onReset={resetRow} locked={!!error}/>
          {new D(schedule.rows.at(-1)!.closing).gt(0)&&<p className="sheet-key reference-status">Saldo pendiente tras la última cuota por ajustes del escenario.</p>}
        </>:!error&&<p className="sheet-key">Ingrese el monto, las tasas y el calendario para ver el cronograma.</p>}
      </section>
      {result&&!error&&result.rows.length>1&&<GraceComparison input={result.schedule.input} mora={result.moraTea} delays={delaysFor(delayEdits,result.rows.length)} edits={edits}/>}
    </main>
  </div>;
}

function GraceComparison({input,mora,delays,edits}:{input:CreditInput;mora:string;delays:number[];edits:SandboxEdits}) {
  const tail="S".repeat(input.months*periodsPerMonth(input.frequency)-1);
  const comparable=Object.fromEntries(Object.entries(edits).map(([row,edit])=>[row,{
    dueDate:edit.dueDate,paidDate:edit.paidDate
  }]));
  try {
    const variants=[["Sin gracia","S"],["Gracia total","T"],["Gracia parcial","P"]].map(([label,first])=>({
      label,grace:first+tail,result:sandbox({...input,grace:first+tail},delays,mora,comparable)
    }));
    return <details className="card comparison">
      <summary>Comparación de gracia</summary>
      <p className="sheet-key">Se compara la primera cuota con el mismo monto, tasa, calendario y atrasos.</p>
      <div className="comparison-grid">
        {variants.map(({label,grace,result})=><div key={label} data-grace={grace[0]}><h3>{label} <small>{grace}</small></h3>
          <Values items={[
            ["Cuota ordinaria",fmt(result.schedule.ordinaryPayment,input.currency)],["Interés",fmt(result.totals.interest,input.currency)],
            ["Mora",fmt(result.totals.lateFee,input.currency)],["Total",fmt(result.totals.totalPaid,input.currency)]
          ]}/>
        </div>)}
      </div>
    </details>;
  } catch {
    return <Notice error={{error:"Revise las fechas ajustadas para comparar las opciones de gracia."}}/>;
  }
}
