"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowRight,Check,Eye} from "lucide-react";
import {D,POLICY,creditLine,periodsPerMonth,today,type Frequency} from "@/lib/finance";
import type {Quote} from "@/lib/service";
import {QuoteSummary,Values} from "./credit-views";
import {EditForm,ProductCard} from "./management";
import {api,Badge,date,Empty,errorMessage,Field,fmt,Modal,Notice,PageTitle,rate,textValue,useErrorFocus,useReplayKey,useSubmission,type ApiError} from "./ui";
import {type ClientRow,type Data,type Go,type Notify,type PackageRow,type Refresh,type RequestRow,type StoreRow} from "./workspace-types";

function ApprovalStatus({client}:{client:ClientRow}) {
  if(client.approval==="APROBADO")return null;
  const pending=client.approval==="PENDIENTE";
  return <div className={"banner"+(pending?"":" danger")} role="status">
    <div><strong>{pending?"Su cuenta está en revisión":"La tienda rechazó su cuenta"}</strong>
    <p>{pending?"La tienda revisará sus datos y le asignará una línea, una tasa y un plazo.":client.approval_note||"Consulte el motivo con su tienda."}</p></div>
  </div>;
}

export function Catalog({data,refresh,notify,go}:{data:Data;refresh:Refresh;notify:Notify;go:Go}) {
  const [product,setProduct]=useState<PackageRow|null>(null),[search,setSearch]=useState("");
  const client=data.clients[0];
  if(!client)return <><PageTitle title="Catálogo"/><Empty>No se encontró su cuenta.</Empty></>;
  const approved=client.approval==="APROBADO",line=creditLine(client.credit_limit,data.credits,today());
  const filtered=data.packages.filter(p=>(p.name+" "+p.detail+" "+p.brand).toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="catalog-page">
    <PageTitle title="Catálogo">
      <Field label="Buscar producto"><input type="search" placeholder="Nombre o descripción" value={search} onChange={e=>setSearch(e.target.value)}/></Field>
    </PageTitle>
    <ApprovalStatus client={client}/>
    {approved&&<div className="catalog-line"><div><span>Línea disponible</span><strong>{fmt(line.available,client.currency)}</strong></div><p>Hasta {client.max_months} {client.max_months===1?"mes":"meses"} · {client.currency}</p></div>}
    {filtered.length?<div className="product-grid">{filtered.map(p=>{
      const exceeds=approved&&new D(p.amount).gt(line.available);
      return <ProductCard product={p} key={p.id} restriction={exceeds?"Su línea disponible es insuficiente para esta compra.":undefined}>
        <button className="primary full" onClick={()=>setProduct(p)} disabled={!approved||exceeds}>Solicitar a crédito <ArrowRight size={16}/></button>
      </ProductCard>;
    })}</div>:<section className="card"><Empty>{data.packages.length?"No hay productos que coincidan con la búsqueda.":"La tienda aún no publicó productos en su moneda."}</Empty></section>}
    {product&&<RequestModal client={client} product={product} onClose={()=>setProduct(null)} onDone={async()=>{
      setProduct(null);await refresh();notify("Solicitud enviada a la tienda.");go("solicitudes");
    }}/>}
  </div>;
}

function installmentLabel(months:number,frequency:Frequency) {
  const count=months*periodsPerMonth(frequency);
  if(count===1)return "1 cuota mensual";
  return `${count} cuotas ${frequency==="MENSUAL"?"mensuales":"quincenales"}`;
}

function TermFields({months,maxMonths,frequency,onChange,error}:{
  months:number;maxMonths:number;frequency:Frequency;onChange:(months:number,frequency:Frequency)=>void;error:ApiError|null
}) {
  return <>
    <Field label="Frecuencia de pago" error={error}>
      <select name="frequency" value={frequency} onChange={e=>onChange(months,e.target.value as Frequency)}>
        <option value="QUINCENAL">Quincenal</option>
        <option value="MENSUAL">Mensual</option>
      </select>
    </Field>
    <Field label="Plazo" error={error}>
      <select name="months" value={months} onChange={e=>onChange(Number(e.target.value),frequency)}>
        {Array.from({length:maxMonths},(_,i)=>i+1).map(n=><option value={n} key={n}>{n} {n===1?"mes":"meses"} · {installmentLabel(n,frequency)}</option>)}
      </select>
    </Field>
  </>;
}

function GraceFields({value,onChange,disabled=false}:{value:string;onChange:(grace:string)=>void;disabled?:boolean}) {
  return <fieldset className="form-stack" disabled={disabled}>
    <legend>Gracia por cuota</legend>
    {value.length===1?<p>Una compra de una sola cuota debe amortizar capital. Elija más cuotas para proponer gracia.</p>:<>
      <p>La gracia se aplica a las primeras cuotas consecutivas. La última debe amortizar capital.</p>
      <div className="form-grid">{Array.from(value,(grace,i)=><Field label={`Cuota ${i+1}`} key={i}>
        <select value={grace} disabled={i===value.length-1}
          onChange={e=>onChange(value.slice(0,i)+e.target.value+value.slice(i+1))}>
          <option value="S">Sin gracia</option>
          <option value="P">Parcial · paga intereses</option>
          <option value="T">Total · capitaliza intereses</option>
        </select>
      </Field>)}</div>
    </>}
  </fieldset>;
}

function RequestModal({client,product,onClose,onDone}:{client:ClientRow;product:PackageRow;onClose:()=>void;onDone:()=>Promise<void>}) {
  const [months,setMonths]=useState(1),[quote,setQuote]=useState<Quote|null>(null);
  const [frequency,setFrequency]=useState<Frequency>("QUINCENAL");
  const [grace,setGrace]=useState("SS");
  const [error,setError]=useState<ApiError|null>(null),submission=useSubmission(),key=useReplayKey(),region=useErrorFocus(error,submission.busy);
  const summary=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(quote)summary.current?.focus();},[quote]);
  const payload={packageId:product.id,months,frequency,grace};
  function change(action:()=>void){action();setQuote(null);setError(null);}
  return <Modal wide={!!quote} title={product.name} onClose={onClose} busy={submission.busy}>
    <div className="modal-body" ref={region}>
      <p className="modal-price">Monto a financiar <strong className="mono">{fmt(quote?.schedule.input.amount??product.amount,product.currency)}</strong></p>
      <form className="form-stack" onSubmit={e=>{
        e.preventDefault();
        void submission.run(async()=>{
          setError(null);
          try {
            if(!quote){setQuote(await api<Quote>("simulate",payload));return;}
            const request={...payload,previewFingerprint:quote.fingerprint};
            await api("requests",{...request,idempotencyKey:key(request)});
            await onDone();
          } catch(e) {
            const issue=errorMessage(e);
            if(quote&&issue.status===409&&issue.field==="previewFingerprint")setQuote(null);
            setError(issue);
          }
        });
      }}>
        <Notice error={error}/>
        {!quote?<fieldset className="form-stack" disabled={submission.busy}>
          <TermFields months={months} maxMonths={client.max_months} frequency={frequency} onChange={(n,next)=>change(()=>{
            setMonths(n);setFrequency(next);setGrace("S".repeat(n*periodsPerMonth(next)));
          })} error={error}/>
          <GraceFields value={grace} onChange={value=>change(()=>setGrace(value))}/>
          <button className="primary full"><Eye size={17}/> {submission.busy?"Calculando…":"Ver cotización"}</button>
        </fieldset>:<>
          <div aria-live="polite" tabIndex={-1} ref={summary}><QuoteSummary schedule={quote.schedule}/></div>
          <div className="form-actions">
            <button className="secondary" type="button" onClick={()=>change(()=>{})} disabled={submission.busy}>Cambiar condiciones</button>
            <button className="primary" disabled={submission.busy}><Check size={17}/> {submission.busy?"Enviando…":"Enviar solicitud"}</button>
          </div>
        </>}
      </form>
    </div>
  </Modal>;
}

export function Purchase({data,store,onDone}:{data:Data;store:StoreRow;onDone:(id:string)=>Promise<void>}) {
  const eligible=data.clients.filter(c=>c.active&&c.approval==="APROBADO");
  const [clientId,setClientId]=useState(eligible[0]?.id??""),client=eligible.find(c=>c.id===clientId);
  const products=data.packages.filter(p=>p.active&&p.currency===client?.currency);
  const [picked,setPicked]=useState(""),product=products.find(p=>p.id===picked)??(!picked?products[0]:undefined);
  const [purchaseDate,setPurchaseDate]=useState(today);
  const [months,setMonths]=useState(1),[frequency,setFrequency]=useState<Frequency>("QUINCENAL");
  const installments=months*periodsPerMonth(frequency);
  const [grace,setGrace]=useState("S".repeat(installments));
  const [review,setReview]=useState<{quote:Quote;payload:Record<string,unknown>}|null>(null),[error,setError]=useState<ApiError|null>(null);
  const quote=review?.quote;
  const submission=useSubmission(),key=useReplayKey(),region=useErrorFocus(error,submission.busy);
  const summary=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(quote)summary.current?.focus();},[quote]);
  const line=client?creditLine(client.credit_limit,data.credits.filter(c=>c.clientId===client.id),today()):null;
  function change(action:()=>void){action();setReview(null);setError(null);}
  function term(n:number,next:Frequency){
    setMonths(n);setFrequency(next);setGrace("S".repeat(n*periodsPerMonth(next)));
  }
  return <>
    <PageTitle title="Nueva venta"/>
    {!eligible.length?<section className="card"><Empty>Primero registre o apruebe a un cliente con línea de crédito.</Empty></section>:<div className={quote?"purchase-layout reviewed":"purchase-layout"}>
      <section className="card">
        <div className="card-head"><h2>{quote?"Vista previa de la venta":"Datos de la venta"}</h2></div>
        <div className="card-body" ref={region}>
          <Notice error={error}/>
          <form className="form-stack" onSubmit={e=>{
            e.preventDefault();
            void submission.run(async()=>{
              setError(null);
              try {
                const payload={storeId:store.id,clientId,packageId:product?.id,purchaseDate,frequency,months,grace};
                if(!review){setReview({quote:await api<Quote>("simulate",payload),payload});return;}
                const request={...review.payload,previewFingerprint:review.quote.fingerprint};
                const result=await api<{id:string}>("credits",{...request,idempotencyKey:key(request)});
                await onDone(result.id);
              } catch(e){
                const issue=errorMessage(e);
                if(issue.status===409&&issue.field==="previewFingerprint")setReview(null);
                setError(issue);
              }
            });
          }}>
            {quote?<><div tabIndex={-1} ref={summary}><p>{quote.clientName} · {quote.packageName}</p><QuoteSummary schedule={quote.schedule}/></div>
              <div className="form-actions">
                <button className="secondary" type="button" onClick={()=>change(()=>{})} disabled={submission.busy}>Editar datos</button>
                <button className="primary" disabled={submission.busy}>{submission.busy?"Registrando…":"Registrar crédito"}</button>
              </div></>:<fieldset className="form-stack" disabled={submission.busy}>
              <Field label="Cliente" hint="Cuenta aprobada y activa." error={error}><select name="clientId" required value={client?.id??""} onChange={e=>change(()=>{setClientId(e.target.value);setPicked("");term(1,frequency);})}>
                <option value="" disabled>Seleccione un cliente</option>{eligible.map(c=><option value={c.id} key={c.id}>{c.name} · {c.currency}</option>)}
              </select></Field>
              <Field label="Producto" hint="Productos disponibles en la moneda del cliente." error={error}><select name="packageId" required value={product?.id??""} onChange={e=>change(()=>setPicked(e.target.value))}>
                <option value="" disabled>{products.length?"Seleccione un producto":"Sin productos disponibles"}</option>
                {products.map(p=><option value={p.id} key={p.id}>{p.name} · {fmt(p.amount,p.currency)}</option>)}
              </select></Field>
              <Field label="Fecha de compra" hint="Empieza en la fecha actual de Lima. Puede registrar una compra anterior." error={error}>
                <input name="purchaseDate" type="date" required min="1900-01-01" max={today()} value={purchaseDate} onChange={e=>change(()=>setPurchaseDate(e.target.value))}/>
              </Field>
              {product&&client&&<TermFields months={months} maxMonths={client.max_months} frequency={frequency} onChange={(n,next)=>change(()=>term(n,next))} error={error}/>}
              {product&&<details className="advanced"><summary>Condiciones avanzadas</summary>
                <div className="form-stack">
                  <GraceFields value={grace} onChange={value=>change(()=>setGrace(value))}/>
                </div>
              </details>}
              <button className="primary full" disabled={!client||!product}><Eye size={17}/> {submission.busy?"Calculando…":"Ver cotización"}</button>
            </fieldset>}
          </form>
        </div>
      </section>
      {client&&!quote&&<aside className="card purchase-terms">
        <div className="card-head"><h2>Condiciones del cliente</h2></div>
        <Values items={[
          ["Línea disponible",fmt(line?.available??"0",client.currency)],
          ["TEA",rate(client.tea)],["TEA moratoria",rate(client.mora_tea??POLICY.mora)],
          ["Corte",`Día ${client.cut_day??store.cut_day}`],["Pago mensual",`Día ${client.pay_day??store.pay_day}`]
        ]}/>
      </aside>}
    </div>}
  </>;
}

function RequestDetail({request:r,client,readOnly,onClose,refresh,notify,go}:{
  request:RequestRow;client:boolean;readOnly:boolean;onClose:()=>void;refresh:Refresh;notify:Notify;go:Go;
}) {
  const [preview,setPreview]=useState<Quote|null>(null),[error,setError]=useState<ApiError|null>(null),[reject,setReject]=useState(false);
  const [grace,setGrace]=useState<string|null>(null),[offer,setOffer]=useState<Quote|null>(null);
  const submission=useSubmission(),key=useReplayKey(),region=useErrorFocus(error,submission.busy);
  const schedule=r.quote_snapshot?.schedule??preview?.schedule,pending=r.status==="PENDIENTE";
  const waiting=r.status==="CONTRAOFERTA",counteroffer=r.counteroffer_snapshot;
  const mayEdit=pending&&!client&&!readOnly;

  function editGrace(value:string|null) {
    setGrace(value);setOffer(null);setError(null);
  }
  async function prepareOffer() {
    if(grace===null)return;
    await submission.run(async()=>{
      setError(null);
      try {
        if(!offer){setOffer(await api<Quote>(`requests/${r.id}/preview`,{grace}));return;}
        await api("requests/offer",{id:r.id,grace,previewFingerprint:offer.fingerprint});
        await refresh();notify("Contrapropuesta enviada. Queda pendiente la respuesta del cliente.");onClose();
      } catch(e) {
        const issue=errorMessage(e);
        if(issue.status===409){setOffer(null);await refresh();}
        setError(issue);
      }
    });
  }
  async function reply(action:"aceptar"|"rechazar") {
    await submission.run(async()=>{
      setError(null);
      try {
        const payload={id:r.id,action,previewFingerprint:r.counteroffer_fingerprint};
        const result=await api<{creditId:string|null}>("requests/offer/reply",{...payload,idempotencyKey:key(payload)});
        await refresh();
        if(result.creditId){notify("Contrapropuesta aceptada. El crédito quedó registrado.");go("cronograma",result.creditId);}
        else {notify("Contrapropuesta rechazada. La solicitud se cerró.");onClose();}
      } catch(e){const issue=errorMessage(e);setError(issue);if(issue.status===409)await refresh();}
    });
  }
  async function approve() {
    await submission.run(async()=>{
      setError(null);
      try {
        if(!schedule){setPreview(await api<Quote>(`requests/${r.id}/preview`));return;}
        const payload={id:r.id,action:"aprobar",previewFingerprint:preview?.fingerprint};
        const result=await api<{creditId:string}>("requests/resolve",{...payload,idempotencyKey:key(payload)});
        await refresh();notify("Solicitud aprobada. El crédito quedó registrado.");go("cronograma",result.creditId);
      } catch(e) {
        const issue=errorMessage(e);
        if(!r.quote_snapshot&&issue.status===409)setPreview(null);
        setError(issue);
        if(issue.status===409)await refresh();
      }
    });
  }
  async function cancel() {
    await submission.run(async()=>{
      setError(null);
      try {await api("requests/cancel",{id:r.id});await refresh();notify("Solicitud cancelada.");onClose();}
      catch(e){const issue=errorMessage(e);setError(issue);if(issue.status===409)await refresh();}
    });
  }
  if(reject)return <EditForm title="Rechazar solicitud" submitLabel="Confirmar rechazo" onClose={()=>setReject(false)} onSave={async(f,k)=>{
    await api("requests/resolve",{id:r.id,action:"rechazar",note:textValue(f,"note"),idempotencyKey:k});await refresh();notify("Solicitud rechazada.");onClose();
  }}>{err=><Field label="Motivo para el cliente" hint="Explique por qué se rechaza esta compra." error={err}><textarea name="note" rows={3} required maxLength={300}/></Field>}</EditForm>;
  return <Modal wide={!!(schedule||offer||counteroffer)} title={r.package_name} onClose={onClose} busy={submission.busy}>
    <div className="modal-body form-stack" ref={region}>
      <div className="split"><p>{!client&&r.client_name+" · "}{date(r.purchase_date)} · {fmt(r.amount,r.currency)}</p><Badge status={r.status}/></div>
      {r.note&&<p className="banner">{r.note}</p>}
      <Notice error={error??((pending||waiting)&&r.review_issue?{error:r.review_issue}:null)}/>
      {waiting&&<p className="banner" role="status">{client?"La tienda ajustó la cotización. Revise el cronograma y confirme si acepta las nuevas condiciones.":"La contrapropuesta está pendiente de la respuesta del cliente."}</p>}
      {counteroffer&&<div><h3>{r.status==="APROBADA"?"Cronograma aceptado":"Contrapropuesta de la tienda"}</h3><QuoteSummary schedule={counteroffer.schedule}/></div>}
      {schedule?(counteroffer||offer?<details className="full-schedule"><summary>Cotización original</summary><QuoteSummary schedule={schedule}/></details>
        :<div><h3>{preview?"Vista previa actual":"Cotización enviada"}</h3><QuoteSummary schedule={schedule}/></div>)
        :pending&&<p>La solicitud se registró antes de guardar las cotizaciones. La tienda debe generar y revisar la vista previa antes de aprobarla.</p>}
      {mayEdit&&grace!==null&&<form className="form-stack" onSubmit={e=>{e.preventDefault();void prepareOffer();}}>
        <GraceFields value={grace} onChange={editGrace} disabled={submission.busy}/>
        {offer&&<div aria-live="polite"><h3>Vista previa de la contrapropuesta</h3><QuoteSummary schedule={offer.schedule}/></div>}
        <div className="form-actions">
          <button className="secondary" type="button" onClick={()=>editGrace(null)} disabled={submission.busy}>Volver a la solicitud</button>
          <button className="primary" disabled={submission.busy}>{submission.busy?"Procesando…":offer?"Enviar contrapropuesta":"Ver contrapropuesta"}</button>
        </div>
      </form>}
      <div className="form-actions">
        {pending&&client&&<button className="secondary" onClick={()=>void cancel()} disabled={submission.busy}>{submission.busy?"Cancelando…":"Cancelar solicitud"}</button>}
        {mayEdit&&grace===null&&<>
          <button className="secondary" onClick={()=>setReject(true)} disabled={submission.busy}>Rechazar</button>
          <button className="secondary" onClick={()=>editGrace(r.grace)} disabled={submission.busy||r.grace.length===1&&!r.review_issue}>Cambiar gracia</button>
          <button className="primary" onClick={()=>void approve()} disabled={submission.busy}>{submission.busy?"Procesando…":schedule?"Aprobar solicitud":"Generar vista previa"}</button>
        </>}
        {waiting&&client&&<>
          <button className="secondary" onClick={()=>void reply("rechazar")} disabled={submission.busy}>Rechazar contrapropuesta</button>
          <button className="primary" onClick={()=>void reply("aceptar")} disabled={submission.busy||!!r.review_issue}>Aceptar y confirmar crédito</button>
        </>}
        {r.credit_id&&<button className="primary" onClick={()=>go("cronograma",r.credit_id!)}>Ver crédito <ArrowRight size={17}/></button>}
      </div>
    </div>
  </Modal>;
}

export function Requests({data,refresh,notify,go,selected}:{data:Data;refresh:Refresh;notify:Notify;go:Go;selected?:string}) {
  const client=data.actor.role==="CLIENTE",pendingClients=data.clients.filter(c=>c.active&&c.approval==="PENDIENTE");
  const request=data.requests.find(r=>r.id===selected);
  const activeClient=client?data.clients[0]:undefined;
  return <>
    <PageTitle title={client?"Mis solicitudes":"Solicitudes"}>
      {client&&<button className="secondary" onClick={()=>go("catalogo")}>Ir al catálogo <ArrowRight size={17}/></button>}
    </PageTitle>
    {activeClient&&<ApprovalStatus client={activeClient}/>}
    <section className="card">
      <div className="card-head"><h2>{client?"Compras solicitadas":"Solicitudes de compra"}</h2><small>{data.requests.length} {data.requests.length===1?"solicitud":"solicitudes"}</small></div>
      {data.requests.length?<div className="record-list">{data.requests.map(r=><article className="record request-record" key={r.id}>
        <div><strong>{r.package_name}</strong><small>{!client&&r.client_name+" · "}{date(r.purchase_date)}</small></div>
        <div><b className="mono">{fmt(r.amount,r.currency)}</b><small>{installmentLabel(r.months,r.frequency)}</small></div>
        <div><Badge status={r.status}/>{r.note&&<small>{r.note}</small>}{(r.status==="PENDIENTE"||r.status==="CONTRAOFERTA")&&r.review_issue&&<small>{r.review_issue}</small>}</div>
        <div className="row-actions">
          <button className={(r.status==="PENDIENTE"&&!client||r.status==="CONTRAOFERTA"&&client)?"secondary":"text-button"} onClick={()=>go("solicitudes",r.id)}>{r.status==="CONTRAOFERTA"?"Ver contrapropuesta":r.status==="PENDIENTE"&&!client?"Revisar solicitud":"Ver solicitud"}</button>
          {r.credit_id&&<button className="text-button" onClick={()=>go("cronograma",r.credit_id!)}>Ver crédito <ArrowRight size={16}/></button>}
        </div>
      </article>)}</div>:<Empty>{client?"Aún no ha enviado solicitudes. Puede empezar en el catálogo.":"No hay solicitudes de compra."}</Empty>}
    </section>
    {!client&&pendingClients.length>0&&<section className="card request-accounts">
      <div className="card-head"><h2>Cuentas en revisión</h2></div>
      <div className="record-list">{pendingClients.map(c=><article className="record account-record" key={c.id}>
        <div><strong>{c.name}</strong><small>{c.document} · {c.currency}</small></div><Badge status={c.approval}/>
        {!data.actor.readOnly&&<button className="text-button" data-account-review={c.id} onClick={()=>go("clientes",c.id)}>Revisar cuenta <ArrowRight size={16}/></button>}
      </article>)}</div>
    </section>}
    {selected&&!request&&<Notice error={{error:"La solicitud no está disponible en esta cuenta."}}/>}
    {request&&<RequestDetail key={request.id} request={request} client={client} readOnly={!!data.actor.readOnly}
      onClose={()=>go("solicitudes")} refresh={refresh} notify={notify} go={go}/>}
  </>;
}
