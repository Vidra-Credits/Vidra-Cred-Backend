import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulate, money, sum, D, lateFee, EXPLORE_LIMITS, type CreditInput} from '../src/lib/finance';
import {sandbox} from '../src/lib/sandbox';
const monthly:CreditInput={amount:'2000',currency:'PEN',tea:'0.20',purchaseDate:'2026-09-15',months:3,cutDay:20,payDay:26,grace:'SSS',frequency:'MENSUAL'};
test('ejemplo del enunciado: sin interés antes del primer periodo, 3 cuotas iguales de 687.18 en octubre, noviembre y diciembre',()=>{
  const s=simulate(monthly);
  assert.equal(s.baseDate,'2026-09-26');
  assert.deepEqual(s.rows.map(r=>r.dueDate),['2026-10-26','2026-11-26','2026-12-26']);
  // Referencia independiente en punto flotante, lejos de empates de medio céntimo.
  const i=Number((Math.pow(1.2,1/12)-1).toFixed(7)),payment=(2000*i/(1-Math.pow(1+i,-3))).toFixed(2);
  assert.equal(payment,'687.18');
  assert.equal(s.rows[0].opening,'2000.00');
  assert.deepEqual(s.rows.map(r=>r.payment),[payment,payment,payment]);
  assert.deepEqual(s.rows.map(r=>r.interest),['30.62','20.57','10.35']);
  assert.equal(s.rows.at(-1)!.closing,'0.00');
  assert.equal(s.totals.payments,money(new D(monthly.amount).plus(s.totals.interest)));
});
test('compra posterior al corte y meses cortos mantienen el día pactado sin deriva',()=>{
  const onCut=simulate({...monthly,purchaseDate:'2026-09-20'});
  assert.equal(onCut.cutDate,'2026-09-20');assert.equal(onCut.rows[0].dueDate,'2026-10-26');
  const s=simulate({...monthly,purchaseDate:'2026-09-21'});
  assert.equal(s.baseDate,'2026-10-26');assert.equal(s.rows[0].dueDate,'2026-11-26');
  const feb=simulate({...monthly,purchaseDate:'2026-01-10',payDay:30});
  assert.deepEqual(feb.rows.map(r=>r.dueDate),['2026-02-28','2026-03-30','2026-04-30']);
  // La fecha de compra solo ubica el corte: el cronograma no cambia con los días hasta el primer periodo.
  assert.deepEqual(simulate({...monthly,purchaseDate:'2026-08-21'}).rows.map(r=>r.interest),simulate(monthly).rows.map(r=>r.interest));
});
test('cronograma editable del enunciado: misma cuota, fórmula del ajuste final y saldo inicial fijo',()=>{
  const e=sandbox(monthly,[0,0,0],'0.35');
  assert.deepEqual(e.rows.map(r=>r.payment),['687.18','687.18','687.18']);
  assert.deepEqual(e.calculations[2].closing,{computed:'10.36'});
  assert.equal(e.rows[2].interest,'10.35');assert.equal(e.calculations[2].annuity?.row,1);
  assert.throws(()=>sandbox(monthly,[0,0,0],'0.35',{0:{driver:'opening',value:'2100'}}),/Monto/);
  const moved=sandbox(monthly,[0,0,0],'0.35',{1:{driver:'opening',value:'1300'}});
  assert.equal(moved.rows[0].closing,'1300.00');assert.equal(moved.rows[1].opening,'1300.00');assert.equal(moved.rows.at(-1)!.closing,'0.00');
  assert.equal(moved.rows[1].payment,moved.rows[2].payment);
  const late=sandbox(monthly,[0,10,0],'0.35');
  assert.equal(late.rows[1].lateFee,lateFee('687.18','2026-11-26','2026-12-06').amount);
});
test('dos escenarios mensuales: gracia total y parcial conservan identidades y saldo cero',()=>{
  for(const grace of ['SSSSS','TSSSS','TPSSS','PPSSS']){
    const input={...monthly,months:5,grace},s=sandbox(input,Array(5).fill(7),'0.35');
    assert.equal(s.rows.length,5);assert.equal(s.rows.at(-1)!.closing,'0.00');
    assert.equal(new Set(s.rows.filter(r=>r.grace==='S').map(r=>r.payment)).size,1);
    s.rows.forEach(r=>{assert.equal(r.total,sum([r.payment,r.lateFee]));assert.equal(r.closing,money(new D(r.opening).plus(r.capitalized).minus(r.principal)));});
    assert.equal(s.totals.totalPaid,sum([s.totals.installments,s.totals.lateFee]));
  }
});
test('sandbox mensual: tasa cero, gracia intermedia y edición inversa',()=>{
  const zero=sandbox({...monthly,tea:'0'},[0,0,0],'0');
  assert.equal(zero.totals.totalPaid,'2000.00');assert.equal(zero.rows.at(-1)!.closing,'0.00');
  assert.ok(zero.rows.every(r=>r.interest==='0.00'));
  const interspersed=sandbox({...monthly,months:5,grace:'SSSSS'},[], '0.35',{2:{grace:'T'}});
  assert.equal(interspersed.rows.at(-1)!.closing,'0.00');
  assert.equal(interspersed.rows[2].payment,'0.00');
  const inverse=sandbox(monthly,[10,10,10],'0.35',{1:{driver:'total',value:'750',lateFee:'5'}});
  assert.equal(inverse.rows[1].payment,'745.00');assert.equal(inverse.rows[1].total,'750.00');
});
test('se usan siete decimales de tasa efectiva en cada cuota',()=>{
  for(const frequency of ['MENSUAL','QUINCENAL'] as const){
    const days=frequency==='MENSUAL'?30:15;
    const amount='1000000',tea='0.18';
    const input={...monthly,amount,tea,frequency,grace:frequency==='MENSUAL'?'TSS':'TPSSSS'};
    const rate=(Math.pow(1.18,days/360)-1).toFixed(7);
    const result=sandbox(input,[],'0.35',{},EXPLORE_LIMITS);
    assert.equal(result.rows[0].opening,'1000000.00');
    assert.notEqual(result.rows[0].interest,money(Number(result.rows[0].opening)*(Math.pow(1.18,days/360)-1)));
    assert.deepEqual(result.rows.map(row=>row.number),Array.from({length:input.grace.length},(_,i)=>i+1));
    result.rows.forEach((row,k)=>{
      assert.equal(row.tea,'0.180000000000');
      assert.equal(row.teq,rate);
      const computed=money(new D(row.opening).mul(rate));
      if(k<result.rows.length-1)assert.equal(row.interest,computed);
      else {assert.equal(result.calculations[k].closing?.computed,computed);assert.equal(row.interest,money(new D(row.payment).minus(row.opening)));}
    });
    assert.equal(result.rows.at(-1)!.closing,'0.00');
  }
});
test('tasa moratoria pactada forma parte del cronograma y determina el recargo',()=>{
  const s=simulate({...monthly,mora:'0.12'});
  assert.equal(s.input.mora,'0.12');
  assert.ok(new D(lateFee(s.rows[0].payment,'2026-10-26','2026-11-05','0.12').amount).lt(lateFee(s.rows[0].payment,'2026-10-26','2026-11-05','0.35').amount));
});
