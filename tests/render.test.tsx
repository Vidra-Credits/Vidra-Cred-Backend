import {test} from "node:test";
import assert from "node:assert/strict";
import {renderToStaticMarkup} from "react-dom/server";
import {pool} from "../src/lib/db";
import {bootstrap} from "../src/lib/service";
import {actorFromRow} from "../src/lib/security";
import {IDS} from "../scripts/demo";
import {Login,Register,Catalog,Requests,Guide,Dashboard,Clients,Packages,Purchase,Simulator,Schedules,PaymentView,CutView,Portal,Stores,type Data} from "../src/components/workspace";

test("las vistas con datos PostgreSQL presentan recorridos y valores financieros",async()=>{
  try {
    async function actor(id:string) {
      return actorFromRow((await pool.query("SELECT * FROM users WHERE id=$1",[id])).rows[0]);
    }
    const data=await bootstrap(await actor(IDS.admin),IDS.store) as Data;
    const client=await bootstrap(await actor(IDS.customer)) as Data;
    const store=data.stores.find(s=>s.id===IDS.store)!;
    const historic=data.credits.find(c=>c.id===IDS.case2)!;
    const noop=()=>{},asyncNoop=async()=>{},refresh=asyncNoop,notify=noop,go=noop;
    const asOf="2026-09-26";
    const views=[
      [<Login onLogin={asyncNoop} connectionError={null}/>,"Iniciar sesión"],
      [<Register onDone={asyncNoop} onBack={noop}/>,"Crear cuenta de cliente"],
      [<Dashboard data={data} asOf={asOf} go={go}/>,"Nueva venta"],
      [<Clients data={data} asOf={asOf} refresh={refresh} notify={notify} go={go}/>,"Línea disponible"],
      [<Packages data={data} refresh={refresh} notify={notify}/>,"Al contado"],
      [<Purchase data={data} store={store} onDone={asyncNoop}/>,"Condiciones avanzadas"],
      [<Schedules data={data} asOf={asOf} selected={historic.id} go={go} refresh={refresh} notify={notify}/>,"Cronograma del crédito"],
      [<PaymentView credit={historic} number={10} onClose={noop} onDone={asyncNoop}/>,"Mora"],
      [<CutView data={data} asOf="2026-11-24" store={store} go={go}/>,"Corte mensual"],
      [<Portal data={client} asOf={asOf} go={go}/>,"Mis créditos"],
      [<Stores data={data} refresh={refresh} notify={notify} openStore={noop}/>,"Pago mensual"],
      [<Catalog data={client} refresh={refresh} notify={notify} go={go}/>,"Solicitar a crédito"],
      [<Requests data={client} refresh={refresh} notify={notify} go={go}/>,"Mis solicitudes"],
      [<Requests data={data} refresh={refresh} notify={notify} go={go}/>,"Solicitudes de compra"],
      [<Guide role="NEGOCIO" go={go}/>,"Prelación de pagos"],
      [<Simulator/>,"Cronograma editable"]
    ] as const;
    const html=views.map(([view,label])=>{
      const markup=renderToStaticMarkup(view);assert.ok(markup.includes(label),label);
      assert.doesNotMatch(markup,/>NaN<|>undefined</);
      return markup;
    });
    for(const text of ["711.58","4,410.06","Pago recibido","Días de atraso","Saldo inicial","TEQ","0.9341","718.22"])
      assert.ok(html[6].includes(text),text);
    for(const label of ["Por cobrar en PEN","Por cobrar en USD","Intereses por mora"])
      assert.ok(html[8].includes(label),label);
    assert.doesNotMatch(html[10],/quincenal/i);
    for(const label of ["Monto (S/)","TEA (%)","TEA moratoria (%)","Fecha de compra","Día de corte","Día de pago","12 meses","Ingrese el monto, las tasas y el calendario"])
      assert.ok(html[15].includes(label),label);
    assert.doesNotMatch(html[15],/Caso de ejemplo|TNA|Modalidad|Moneda|Pago único|compensator|type="number"|type="checkbox"|<table\b/);
  } finally {await pool.end();}
});
