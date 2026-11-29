import type Decimal from "decimal.js";
import {D, money, sum, simulate, lateFee, addDays, daysBetween, dateOnly, closingInstallment, RuleError, POLICY_LIMITS, EXPLORE_LIMITS, MAX_DELAY_DAYS, validateMoratoryRate, type Limits, type CreditInput, type Grace, type ScenarioRow} from './finance';

export type Driver = 'opening'|'interest'|'payment'|'principal'|'closing'|'total';
export type CellEdit = {dueDate?:string; grace?:Grace; paidDate?:string; lateFee?:string; driver?:Driver; value?:string};
export type SandboxEdits = Record<number,CellEdit>;
type AnnuityTrace={row:number;opening:string;growth:string;factor:string};
/** Interés calculado (saldo × tasa) antes del ajuste de redondeo de la última cuota. */
type ClosingTrace={computed:string};
/** Each row's last edited financial value drives its dependent formulas. Rates and balances carry forward. */
export function sandbox(input:CreditInput, delays:number[], moraTea:string, edits:SandboxEdits={}, limits?:Limits) {
  if(Object.values(edits).some(edit=>"tea" in edit||"teq" in edit))
    throw new RuleError("Cambie la TEA general para recalcular todas las cuotas.","tea");
  edits=Object.fromEntries(Object.entries(edits).map(([k,v])=>[k,{...v}]));
  if(edits[0]?.driver==='opening')throw new RuleError('El saldo inicial de la cuota 1 es el monto del escenario. Cámbielo en «Monto».');
  const schedule=simulate(input,limits??{...EXPLORE_LIMITS,teaMin:"0"}), mora=new D(moraTea), last=schedule.rows.length-1;
  // An opening balance is the previous row's closing balance, never an independent constant.
  for(let k=1;k<=last;k++)if(edits[k]?.driver==='opening'){
    edits[k-1]={...edits[k-1],driver:'closing',value:edits[k].value};delete edits[k].driver;delete edits[k].value;
  }
  if(!mora.isFinite()||mora.lt(0)||mora.gt(2))throw new RuleError('La tasa moratoria debe estar entre 0 y 200 %.');
  if(limits)validateMoratoryRate(mora,input.tea);
  if(limits===POLICY_LIMITS) {
    const effectiveGrace=schedule.rows.map((row,index)=>edits[index]?.grace??row.grace).join("");
    if(!/^[TP]*S+$/.test(effectiveGrace)) {
      throw new RuleError("La gracia va al inicio y debe quedar al menos una cuota que amortice.","grace");
    }
  }
  const value=(s:string)=>{if(!/^\d+(\.\d{1,12})?$/.test(s))throw new RuleError('Ingrese un número no negativo con hasta 12 decimales.');return new D(s);};
  const periodicRate=new D(schedule.teq);
  let balance=new D(schedule.rows[0].opening), previousPaid='', previousDue=schedule.baseDate, dirty=false, dateShift=0, ordinary:Decimal|null=null;
  const rows:ScenarioRow[]=[],calculations:{annuity:AnnuityTrace|null;closing:ClosingTrace|null;edit:CellEdit}[]=[];
  let annuityTrace:AnnuityTrace|null=null;
  for(let k=0;k<=last;k++) {
    const base=schedule.rows[k], edit=edits[k]??{};
    if(edit.driver||edit.grace!==undefined){dirty=true;ordinary=null;}
    if(edit.dueDate)dateShift=daysBetween(base.dueDate,dateOnly(edit.dueDate));
    const grace=edit.grace??base.grace, dueDate=addDays(base.dueDate,dateShift);
    if(dueDate<=previousDue)throw new RuleError(`Cuota ${k+1}: el vencimiento debe ser posterior al anterior.`);
    previousDue=dueDate;
    if(edit.driver==='opening')balance=value(edit.value!);
    const opening=money(balance);
    let interest=edit.driver==='interest'?money(value(edit.value!)):money(balance.mul(periodicRate));
    let payment='0.00', principal='0.00', capitalized='0.00', usedAnnuity:AnnuityTrace|null=null, closing:ClosingTrace|null=null;
    const requested=delays[k]??0;
    if(!Number.isInteger(requested)||requested<0||requested>MAX_DELAY_DAYS)throw new RuleError(`El atraso debe ser un entero entre 0 y ${MAX_DELAY_DAYS}.`);
    let paidDate=edit.paidDate?dateOnly(edit.paidDate):addDays(dueDate,requested);
    if(paidDate<dueDate)throw new RuleError('La fecha de pago simulado debe ser igual o posterior al vencimiento.');
    if(previousPaid&&paidDate<previousPaid)paidDate=previousPaid;
    const daysLate=daysBetween(dueDate,paidDate);
    if(grace!=="T"&&daysLate>MAX_DELAY_DAYS) {
      throw new RuleError(`Cuota ${k+1}: el atraso no puede superar ${MAX_DELAY_DAYS} días.`,"delay");
    }
    const factor=mora.plus(1).pow(new D(daysLate).div(360)).minus(1);
    if(grace==='T') {
      if((edit.driver&&edit.driver!=='opening'&&edit.driver!=='interest')||(edit.lateFee!==undefined&&!value(edit.lateFee).eq(0)))throw new RuleError(`Cuota ${k+1}: cambie la gracia a S para editar el pago o la mora de una fila de gracia total.`);
      capitalized=interest;balance=balance.plus(interest);ordinary=null;
    }
    else {
      if(ordinary===null){
        let growth=new D(1),payments=new D(0);
        for(let j=k;j<=last;j++){
          const futureGrace=edits[j]?.grace??schedule.rows[j].grace;
          if(futureGrace!=="P"){growth=growth.mul(periodicRate.plus(1));payments=payments.mul(periodicRate.plus(1));}
          if(futureGrace==="S")payments=payments.plus(1);
        }
        ordinary=payments.eq(0)?new D(0):new D(money(balance.mul(growth).div(payments)));
        annuityTrace={row:k+1,opening,growth:growth.toFixed(12),factor:payments.toFixed(12)};
      }
      payment=grace==='P'?interest:dirty?money(ordinary):base.payment;
      const manual=edit.driver==='payment'||edit.driver==='principal'||edit.driver==='closing'||edit.driver==='total';
      if(grace==='S'&&k===last&&!manual) {
        if(edit.driver==='interest')payment=money(balance.plus(interest));
        else {const computed=interest;({interest,payment}=closingInstallment(balance,interest,payment));closing={computed};}
      }
      if(edit.driver==='payment')payment=money(value(edit.value!));
      if(edit.driver==='principal')payment=money(value(edit.value!).plus(interest));
      if(edit.driver==='closing')payment=money(balance.minus(value(edit.value!)).plus(interest));
      if(edit.driver==='total')payment=edit.lateFee!==undefined?money(value(edit.value!).minus(value(edit.lateFee))):money(value(edit.value!).div(factor.plus(1)));
      principal=money(new D(payment).minus(interest));
      if(new D(principal).lt(0)||new D(principal).gt(balance))throw new RuleError(`Cuota ${k+1}: el pago debe cubrir el interés y como máximo el saldo más el interés.`);
      if(grace==='P'&&!new D(principal).eq(0))throw new RuleError('La gracia parcial paga solo interés. Cambie la gracia a S para amortizar.');
      if(grace==="S"&&!edit.driver&&(k<last||payment===money(ordinary)))usedAnnuity=annuityTrace;
      balance=balance.minus(principal);previousPaid=paidDate;
      if(edit.driver||grace==="P")ordinary=null;
    }
    const fee=grace==='T'?'0.00':edit.lateFee!==undefined?money(value(edit.lateFee)):lateFee(payment,dueDate,paidDate,mora.toString()).amount;
    if(edit.driver==='total'&&money(new D(payment).plus(fee))!==money(value(edit.value!)))throw new RuleError('Ese total no concilia al céntimo con la mora. Ajuste la cuota base o la mora.');
    rows.push({...base,dueDate,grace,opening,interest,payment,principal,closing:money(balance),capitalized,requestedDelay:grace==='T'?0:requested,paidDate:grace==='T'?null:paidDate,daysLate:grace==='T'?0:daysLate,lateFee:fee,total:money(new D(payment).plus(fee))});
    calculations.push({annuity:usedAnnuity,closing,edit});
  }
  schedule.rows=rows;
  schedule.ordinaryPayment=rows.find(r=>r.grace==='S')?.payment??rows[0].payment;
  schedule.totals={interest:sum(rows.map(r=>r.interest)),cashInterest:sum(rows.filter(r=>r.grace!=='T').map(r=>r.interest)),capitalized:sum(rows.map(r=>r.capitalized)),payments:sum(rows.map(r=>r.payment)),principal:sum(rows.map(r=>r.principal))};
  const lateTotal=sum(rows.map(r=>r.lateFee));
  return {schedule,rows,calculations,moraTea:mora.toFixed(12),totals:{installments:schedule.totals.payments,lateFee:lateTotal,totalPaid:sum(rows.map(r=>r.total)),interest:schedule.totals.interest,financialCost:money(new D(schedule.totals.interest).plus(lateTotal))}};
}
