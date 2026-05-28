import { useState, useCallback, useMemo, useEffect } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, ReferenceLine } from "recharts";

// ── Sector / color maps ────────────────────────────────────────────────────────
const SECTOR_MAP = {
  ITUB4:"Financeiro", ITSA4:"Financeiro", SANB11:"Financeiro", BPAC11:"Financeiro",
  PETR4:"Petróleo & Gás", PETR3:"Petróleo & Gás", PRIO3:"Petróleo & Gás", VBBR3:"Petróleo & Gás",
  VALE3:"Mineração",
  EQTL3:"Energia Elétrica", ENGI11:"Energia Elétrica", ISAE4:"Energia Elétrica",
  ENEV3:"Energia Elétrica", CPLE3:"Energia Elétrica",
  SBSP3:"Saneamento",
  B3SA3:"Bolsa & Mercados",
  SUZB3:"Papel & Celulose",
  AXIA3:"Concessões", AXIA7:"Concessões",
  MULT3:"Shoppings", ALOS3:"Shoppings",
  MOTV3:"Telecom",
  XPBR31:"BDR", Plural_BDR:"BDR",
  PLRRR:"Caixa",
};
const SECTOR_COLOR = {
  "Financeiro":"#6b8cba","Petróleo & Gás":"#b8944a","Mineração":"#8a9ba8",
  "Energia Elétrica":"#5a9e7a","Saneamento":"#4e8899","Bolsa & Mercados":"#9b7db5",
  "Papel & Celulose":"#7a9e5a","Concessões":"#c47a5a","Shoppings":"#b5697a",
  "Telecom":"#5a8899","BDR":"#8877aa","Caixa":"#666666","Outros":"#555555",
};

// ── Default portfolio ──────────────────────────────────────────────────────────
const DEFAULT_DATA = {
  meta:{ pl:924980457.114043, caixaDinheiro:57422448.90113, expComprada:0.919065, expCaixa:0.080935 },
  positions:[
    {ativo:"ITUB4",qtd:834343,exp:0.038958},{ativo:"PETR4",qtd:845533,exp:0.044864},
    {ativo:"VALE3",qtd:576572,exp:0.050602},{ativo:"ITSA4",qtd:5896482,exp:0.088736},
    {ativo:"ISAE4",qtd:801895,exp:0.025583},{ativo:"EQTL3",qtd:1218955,exp:0.055770},
    {ativo:"PRIO3",qtd:413592,exp:0.029694},{ativo:"AXIA3",qtd:1287624,exp:0.086377},
    {ativo:"AXIA7",qtd:227285,exp:0.014731},{ativo:"SANB11",qtd:650138,exp:0.020411},
    {ativo:"ENGI11",qtd:620429,exp:0.035429},{ativo:"SBSP3",qtd:1023980,exp:0.036698},
    {ativo:"B3SA3",qtd:2080297,exp:0.040550},{ativo:"SUZB3",qtd:710040,exp:0.033653},
    {ativo:"VBBR3",qtd:1016294,exp:0.036587},{ativo:"BPAC11",qtd:403390,exp:0.025879},
    {ativo:"MULT3",qtd:1009215,exp:0.034609},{ativo:"ALOS3",qtd:1133349,exp:0.037554},
    {ativo:"ENEV3",qtd:846434,exp:0.024780},{ativo:"MOTV3",qtd:1754280,exp:0.030345},
    {ativo:"Plural_BDR",qtd:9174375.326099,exp:0.018364},{ativo:"XPBR31",qtd:275072,exp:0.028037},
    {ativo:"CPLE3",qtd:2926215,exp:0.050300},{ativo:"PETR3",qtd:522590,exp:0.030921},
    {ativo:"PLRRR",qtd:10758429.647757,exp:0.014147},
  ],
  date:"30/04/2026",
};

// ── B3 API ─────────────────────────────────────────────────────────────────────
// The B3 endpoint blocks CORS from browsers, so we route through a public CORS proxy.
// corsproxy.io is reliable and free for low-volume usage.
const B3_BASE = "https://sistemaswebb3-listados.b3.com.br/indexProxy/indexCall/GetPortfolioDay/";
const PROXY   = "https://corsproxy.io/?url=";

function b3Token(index, page = 1, pageSize = 120) {
  const payload = JSON.stringify({ language:"pt-br", pageNumber:page, pageSize, index, segment:"1" });
  return btoa(unescape(encodeURIComponent(payload)));
}

async function fetchIndexPage(index, page, signal) {
  const token = b3Token(index, page);
  const url   = PROXY + encodeURIComponent(B3_BASE + token);
  const res   = await fetch(url, { headers:{ "x-requested-with":"XMLHttpRequest" }, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Returns { TICKER: weight_pct } e.g. { ITUB4: 8.45 }
async function fetchFullIndex(index, signal) {
  const first = await fetchIndexPage(index, 1, signal);
  // Response shape: { results: [{cod, asset, type, theoricalQty, part}, ...], page: {totalRecords, ...} }
  const items = first?.results ?? first?.Results ?? [];
  const total = first?.page?.totalRecords ?? first?.totalRecords ?? items.length;
  const pageSize = 120;
  const totalPages = Math.ceil(total / pageSize);

  let allItems = [...items];
  for (let p = 2; p <= Math.min(totalPages, 5); p++) {
    const extra = await fetchIndexPage(index, p, signal);
    allItems = allItems.concat(extra?.results ?? extra?.Results ?? []);
  }

  const map = {};
  for (const item of allItems) {
    const ticker = (item.cod || item.Cod || item.code || "").trim();
    // part comes as string "8,450" (BR locale) or number
    const rawPart = item.part ?? item.Part ?? item.participation ?? 0;
    const part = typeof rawPart === "string"
      ? parseFloat(rawPart.replace(/\./g,"").replace(",","."))
      : rawPart;
    if (ticker && !isNaN(part) && part > 0) map[ticker] = part;
  }
  return map;
}

// ── CSV parser ─────────────────────────────────────────────────────────────────
function parsePortfolioCSV(text) {
  const lines = text.trim().split("\n");
  const r = {meta:{},positions:[]};
  let hdr = false;
  for (const line of lines) {
    const c = line.split(/[,;\t]/).map(x=>x.trim().replace(/"/g,""));
    if (!hdr) {
      if (/patrimonio/i.test(c[0]))       { r.meta.pl=parseFloat(c[1]); continue; }
      if (/caixa dinheiro/i.test(c[0]))   { r.meta.caixaDinheiro=parseFloat(c[1]); continue; }
      if (/exposi.+comprada/i.test(c[0])) { r.meta.expComprada=parseFloat(c[1]); continue; }
      if (/exposi.+caixa/i.test(c[0]))    { r.meta.expCaixa=parseFloat(c[1]); continue; }
      if (c[0]==="Ativo")                  { hdr=true; continue; }
    } else {
      const [ativo,q,e]=[c[0],parseFloat(c[1]),parseFloat(c[2])];
      if (ativo&&q>0&&e>0) r.positions.push({ativo,qtd:q,exp:e});
    }
  }
  return r;
}

// ── Helpers ────────────────────────────────────────────────────────────────────
const pct  = (n,d=2) => (n*100).toFixed(d)+"%";
const fmtN = (n,d=0) => n==null||isNaN(n)?"—":n.toLocaleString("pt-BR",{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtM = n => n>=1e9?"R$ "+(n/1e9).toFixed(3)+"B":n>=1e6?"R$ "+(n/1e6).toFixed(1)+"M":"R$ "+fmtN(n,0);

// ── Design tokens ──────────────────────────────────────────────────────────────
const C = {
  bg:"#0d0d0d", surface:"#141414", surface2:"#1a1a1a",
  border:"#252525", border2:"#1e1e1e",
  text:"#d4d4d4", sub:"#888888", muted:"#444444",
  accent:"#c8a96e", positive:"#5a9e7a", negative:"#c46a6a", white:"#f0f0f0",
  ibov:"#6b8cba", idiv:"#c47a5a",
};

// ── Tooltip components ─────────────────────────────────────────────────────────
const Tip = ({active,payload,label})=>{
  if (!active||!payload?.length) return null;
  return (
    <div style={{background:C.surface2,border:`1px solid ${C.border}`,padding:"8px 14px",fontSize:12}}>
      {label&&<div style={{color:C.sub,marginBottom:3,fontSize:11}}>{label}</div>}
      <div style={{color:C.text,fontWeight:600}}>{typeof payload[0].value==="number"?pct(payload[0].value/100):payload[0].value}</div>
    </div>
  );
};
const PieTip = ({active,payload})=>{
  if (!active||!payload?.length) return null;
  return (
    <div style={{background:C.surface2,border:`1px solid ${C.border}`,padding:"8px 14px",fontSize:12}}>
      <div style={{color:C.sub,marginBottom:2,fontSize:11}}>{payload[0].name}</div>
      <div style={{color:C.text,fontWeight:600}}>{pct(payload[0].value/100)}</div>
    </div>
  );
};
const OUTip = ({active,payload,label})=>{
  if (!active||!payload?.length) return null;
  return (
    <div style={{background:C.surface2,border:`1px solid ${C.border}`,padding:"10px 14px",fontSize:12,minWidth:160}}>
      <div style={{color:C.sub,marginBottom:6,fontSize:11,fontWeight:600}}>{label}</div>
      {payload.map(p=>(
        <div key={p.dataKey} style={{display:"flex",justifyContent:"space-between",gap:16,marginBottom:3}}>
          <span style={{color:p.fill,fontSize:11}}>{p.name}</span>
          <span style={{color:C.text,fontWeight:700}}>{p.value>0?"+":""}{p.value.toFixed(2)}pp</span>
        </div>
      ))}
    </div>
  );
};

// ── KPI Card ───────────────────────────────────────────────────────────────────
function KPI({label,value,sub,note,color}) {
  return (
    <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"16px 18px",borderTop:`2px solid ${color||C.accent}`}}>
      <div style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",marginBottom:10}}>{label}</div>
      <div style={{fontSize:21,fontWeight:700,color:color||C.accent,letterSpacing:"-0.01em"}}>{value}</div>
      {sub  && <div style={{fontSize:11,color:C.sub,marginTop:5}}>{sub}</div>}
      {note && <div style={{fontSize:10,color:C.muted,marginTop:3,fontStyle:"italic"}}>{note}</div>}
    </div>
  );
}

// ── Benchmark status badge ─────────────────────────────────────────────────────
function IndexBadge({label,color,status,count,lastFetch,attempts,onRetry}) {
  const isLoading = status==="loading";
  const isOk      = status==="ok";
  const isError   = status==="error";

  const borderColor = isOk ? color : isError ? C.negative+"66" : C.border;
  const dotColor    = isOk ? color : isLoading ? C.accent : isError ? C.negative : C.muted;
  const labelColor  = isOk ? color : isLoading ? C.accent : isError ? C.negative : C.sub;

  return (
    <div style={{
      display:"flex",alignItems:"center",gap:12,
      background:C.surface,border:`1px solid ${borderColor}`,
      borderRadius:5,padding:"12px 16px",flex:1,transition:"border-color 0.3s",
    }}>
      {isLoading
        ? <div style={{width:10,height:10,flexShrink:0,position:"relative"}}>
            <div style={{
              width:10,height:10,borderRadius:"50%",
              border:`2px solid ${C.accent}`,borderTopColor:"transparent",
              animation:"spin 0.8s linear infinite",
            }}/>
          </div>
        : <div style={{
            width:8,height:8,borderRadius:"50%",background:dotColor,flexShrink:0,
            boxShadow:isOk?`0 0 6px ${color}66`:isError?`0 0 6px ${C.negative}44`:"none",
          }}/>
      }

      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12,fontWeight:600,color:labelColor,letterSpacing:"0.08em",textTransform:"uppercase"}}>
          {label}
        </div>
        <div style={{fontSize:10,color:C.muted,marginTop:3,lineHeight:1.4}}>
          {isOk && `${count} ativos carregados · ${lastFetch}`}
          {isLoading && <span style={{color:C.accent}}>Conectando à B3{attempts>1?` · tentativa ${attempts}`:""} …</span>}
          {isError && <span style={{color:C.negative}}>Sem resposta da B3{attempts>1?` após ${attempts} tentativas`:""} · verifique sua conexão</span>}
          {status==="idle" && "Aguardando"}
        </div>
      </div>

      {(isError||status==="idle") && (
        <button
          onClick={onRetry}
          style={{
            background:isError?C.negative+"18":"transparent",
            border:`1px solid ${isError?C.negative:C.muted}`,
            borderRadius:4,color:isError?C.negative:C.sub,
            padding:"5px 12px",cursor:"pointer",fontSize:11,
            fontFamily:"inherit",flexShrink:0,fontWeight:500,letterSpacing:"0.04em",
          }}
        >
          ↺ Tentar novamente
        </button>
      )}
      {isLoading && <div style={{fontSize:10,color:C.muted,flexShrink:0}}>aguarde…</div>}
    </div>
  );
}

// ── Over/Under tab ─────────────────────────────────────────────────────────────
const OFF_BM_SKIP = new Set(["Plural_BDR","PLRRR","INDZ25","INDQ25","INDV25","INDZ24","INDJ25","INDG25","INDM25","INDG24","INDQ24","INDM26","WING26","INDJ26"]);

function BenchmarkTab({positions, ibov, idiv, ibovStatus, idivStatus}) {
  const [bm, setBm]         = useState("ibov");
  const [view, setView]     = useState("ativo");
  const [filter, setFilter] = useState("all");

  const bmData   = bm==="ibov" ? ibov : idiv;
  const bmStatus = bm==="ibov" ? ibovStatus : idivStatus;
  const bmColor  = bm==="ibov" ? C.ibov : C.idiv;
  const bmLabel  = bm==="ibov" ? "IBOVESPA" : "IDIV";
  const bmLoaded = bmStatus==="ok" && Object.keys(bmData).length > 0;

  const fundMap = useMemo(()=>{
    const m={};
    for (const p of positions) if (!OFF_BM_SKIP.has(p.ativo)) m[p.ativo]=(m[p.ativo]||0)+p.exp*100;
    return m;
  },[positions]);

  const fundSectorMap = useMemo(()=>{
    const m={};
    for (const p of positions){ const s=SECTOR_MAP[p.ativo]||"Outros"; m[s]=(m[s]||0)+p.exp*100; }
    return m;
  },[positions]);

  const bmSectorMap = useMemo(()=>{
    const m={};
    for (const [t,w] of Object.entries(bmData)){ const s=SECTOR_MAP[t]||"Outros"; m[s]=(m[s]||0)+w; }
    return m;
  },[bmData]);

  const allTickers = useMemo(()=>{
    const s=new Set([...Object.keys(fundMap),...Object.keys(bmData)]);
    return [...s].filter(t=>!OFF_BM_SKIP.has(t));
  },[fundMap,bmData]);

  const tickerRows = useMemo(()=>
    allTickers.map(ticker=>({
      ticker,
      fund:  fundMap[ticker] || 0,
      bmW:   bmData[ticker]  || 0,
      diff: (fundMap[ticker]||0) - (bmData[ticker]||0),
      inFund: (fundMap[ticker]||0) > 0,
      inBm:   (bmData[ticker] ||0) > 0,
      sec: SECTOR_MAP[ticker]||"Outros",
    })).sort((a,b)=>b.diff-a.diff),
    [allTickers,fundMap,bmData]
  );

  const sectorRows = useMemo(()=>{
    const all=new Set([...Object.keys(fundSectorMap),...Object.keys(bmSectorMap)]);
    return [...all].map(s=>({
      sector:s,
      fund:  fundSectorMap[s]||0,
      bmW:   bmSectorMap[s] ||0,
      diff: (fundSectorMap[s]||0)-(bmSectorMap[s]||0),
    })).sort((a,b)=>b.diff-a.diff);
  },[fundSectorMap,bmSectorMap]);

  const overCount  = tickerRows.filter(r=>r.diff>0.3&&r.inBm).length;
  const underCount = tickerRows.filter(r=>r.diff<-0.3&&r.inBm).length;
  const offBmCount = tickerRows.filter(r=>!r.inBm&&r.inFund).length;
  const zeroCount  = tickerRows.filter(r=>r.inBm&&!r.inFund).length;

  const filtered = view==="ativo"
    ? tickerRows.filter(r=>{
        if (filter==="over")  return r.diff > 0;
        if (filter==="under") return r.diff < 0;
        if (filter==="offbm") return !r.inBm && r.inFund;
        return true;
      })
    : sectorRows;

  const chartData = view==="ativo"
    ? [...tickerRows].sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)).slice(0,16)
        .sort((a,b)=>b.diff-a.diff)
        .map(r=>({name:r.ticker, diff:+r.diff.toFixed(2)}))
    : [...sectorRows].map(r=>({name:r.sector, diff:+r.diff.toFixed(2)}));

  // Loading / error state
  if (bmStatus==="loading") {
    return (
      <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",minHeight:280,gap:12,color:C.sub}}>
        <div style={{fontSize:28,opacity:0.4,animation:"spin 1.5s linear infinite"}}>⟳</div>
        <div style={{fontSize:13}}>Buscando composição do <span style={{color:bmColor}}>{bmLabel}</span> na B3…</div>
        <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }
  if (bmStatus==="error"||!bmLoaded) {
    return (
      <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",minHeight:280,gap:10,color:C.sub,textAlign:"center"}}>
        <div style={{fontSize:28,opacity:0.3}}>⚠</div>
        <div style={{fontSize:13,color:C.sub}}>
          {bmStatus==="error"
            ? <>Não foi possível buscar os dados do <span style={{color:bmColor}}>{bmLabel}</span> automaticamente.<br/>
               <span style={{fontSize:11,color:C.muted}}>A B3 pode estar bloqueando requisições externas. Tente recarregar ou selecione o outro índice.</span></>
            : <>Selecione <span style={{color:C.ibov}}>IBOVESPA</span> ou <span style={{color:C.idiv}}>IDIV</span> para visualizar o over/under.</>
          }
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Controls */}
      <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:16,flexWrap:"wrap"}}>
        {/* Benchmark toggle */}
        <div style={{display:"flex",gap:0,border:`1px solid ${C.border}`,borderRadius:5,overflow:"hidden"}}>
          {[["ibov","IBOVESPA",C.ibov],["idiv","IDIV",C.idiv]].map(([id,label,col])=>(
            <button key={id} onClick={()=>setBm(id)} style={{
              background:bm===id?col+"22":"transparent",border:"none",
              borderRight:`1px solid ${C.border}`,
              color:bm===id?col:C.sub,fontWeight:bm===id?700:400,
              padding:"7px 18px",cursor:"pointer",fontSize:12,letterSpacing:"0.06em",
              fontFamily:"inherit",transition:"all 0.15s",
            }}>{label}</button>
          ))}
        </div>

        {/* View toggle */}
        <div style={{display:"flex",gap:0,border:`1px solid ${C.border}`,borderRadius:5,overflow:"hidden"}}>
          {[["ativo","Por Ativo"],["setor","Por Setor"]].map(([id,label])=>(
            <button key={id} onClick={()=>setView(id)} style={{
              background:view===id?C.surface2:"transparent",border:"none",
              borderRight:`1px solid ${C.border}`,
              color:view===id?C.text:C.sub,fontWeight:view===id?600:400,
              padding:"7px 16px",cursor:"pointer",fontSize:12,fontFamily:"inherit",
            }}>{label}</button>
          ))}
        </div>

        {/* Filter chips */}
        {view==="ativo" && (
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            {[
              ["all",   "Todos",                    C.sub],
              ["over",  `Overweight (${overCount})`,  C.positive],
              ["under", `Underweight (${underCount})`,C.negative],
              ["offbm", `Fora do índice (${offBmCount})`, C.accent],
            ].map(([id,label,col])=>(
              <button key={id} onClick={()=>setFilter(id)} style={{
                background:filter===id?col+"22":"transparent",
                border:`1px solid ${filter===id?col:C.muted}`,
                borderRadius:4,color:filter===id?col:C.sub,
                padding:"4px 11px",cursor:"pointer",fontSize:11,fontFamily:"inherit",
                transition:"all 0.15s",
              }}>{label}</button>
            ))}
          </div>
        )}

        {view==="ativo" && zeroCount>0 && (
          <div style={{marginLeft:"auto",fontSize:10,color:C.muted}}>
            Zerado no fundo, no índice: <span style={{color:C.sub}}>{zeroCount}</span>
          </div>
        )}
      </div>

      {/* Bar chart */}
      <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"16px 18px",marginBottom:16}}>
        <div style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",marginBottom:14}}>
          Active Weight vs {bmLabel} — diferença em pp
          {view==="ativo"&&<span style={{color:C.muted}}> · top 16 por magnitude</span>}
        </div>
        <ResponsiveContainer width="100%" height={view==="setor"?260:300}>
          <BarChart data={chartData} margin={{top:4,right:12,left:10,bottom:view==="ativo"?52:36}}>
            <CartesianGrid strokeDasharray="2 5" stroke={C.border} vertical={false}/>
            <XAxis dataKey="name"
              tick={{fill:C.sub,fontSize:10,fontFamily:"monospace"}}
              angle={view==="ativo"?-45:0}
              textAnchor={view==="ativo"?"end":"middle"}
              interval={0}/>
            <YAxis tick={{fill:C.sub,fontSize:10,fontFamily:"monospace"}} tickFormatter={v=>(v>0?"+":"")+v+"pp"}/>
            <ReferenceLine y={0} stroke={C.muted} strokeWidth={1}/>
            <Tooltip content={<OUTip/>}/>
            <Bar dataKey="diff" name={`vs ${bmLabel}`} radius={[2,2,0,0]}>
              {chartData.map(d=>(<Cell key={d.name} fill={d.diff>=0?C.positive:C.negative} fillOpacity={0.85}/>))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Table */}
      <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,overflow:"hidden"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead>
            <tr style={{background:C.surface2,borderBottom:`1px solid ${C.border}`}}>
              {view==="ativo"
                ? ["#","Ativo","Setor","Fundo",bmLabel,"Active Weight","Tag"].map((h,i)=>(
                    <th key={h} style={{padding:"9px 14px",textAlign:i<2?"left":i===6?"center":"right",fontSize:9,letterSpacing:"0.12em",textTransform:"uppercase",color:C.sub,fontWeight:600}}>{h}</th>
                  ))
                : ["Setor","Fundo",bmLabel,"Active Weight"].map((h,i)=>(
                    <th key={h} style={{padding:"9px 14px",textAlign:i===0?"left":"right",fontSize:9,letterSpacing:"0.12em",textTransform:"uppercase",color:C.sub,fontWeight:600}}>{h}</th>
                  ))
              }
            </tr>
          </thead>
          <tbody>
            {view==="ativo"
              ? filtered.map((r,i)=>{
                  const col=SECTOR_COLOR[r.sec]||"#555";
                  const diffCol=r.diff>0.1?C.positive:r.diff<-0.1?C.negative:C.sub;
                  const bg=i%2===0?C.surface:"#161616";
                  const tag=!r.inBm&&r.inFund?"OFF-BM":r.inBm&&!r.inFund?"ZERO":null;
                  const tagCol=!r.inBm&&r.inFund?C.accent:C.muted;
                  return (
                    <tr key={r.ticker} className="pr" style={{borderBottom:`1px solid ${C.border2}`}}>
                      <td style={{padding:"8px 14px",color:C.muted,fontSize:10,textAlign:"center",background:bg}}>{i+1}</td>
                      <td style={{padding:"8px 14px",background:bg}}><span style={{fontWeight:700,color:col,fontSize:13}}>{r.ticker}</span></td>
                      <td style={{padding:"8px 14px",background:bg}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:10,color:C.sub}}>
                          <span style={{width:5,height:5,borderRadius:"50%",background:col,flexShrink:0,display:"inline-block"}}/>{r.sec}
                        </span>
                      </td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",color:C.text,background:bg}}>{r.fund>0?r.fund.toFixed(2)+"%":"—"}</td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",color:C.sub,background:bg}}>{r.bmW>0?r.bmW.toFixed(2)+"%":"—"}</td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",fontWeight:700,color:diffCol,background:bg}}>
                        {r.diff>0?"+":""}{r.diff.toFixed(2)}pp
                      </td>
                      <td style={{padding:"8px 14px",textAlign:"center",background:bg}}>
                        {tag&&(<span style={{fontSize:9,letterSpacing:"0.1em",color:tagCol,border:`1px solid ${tagCol}`,borderRadius:3,padding:"1px 6px"}}>{tag}</span>)}
                      </td>
                    </tr>
                  );
                })
              : filtered.map((r,i)=>{
                  const col=SECTOR_COLOR[r.sector]||"#555";
                  const diffCol=r.diff>0.5?C.positive:r.diff<-0.5?C.negative:C.sub;
                  const bg=i%2===0?C.surface:"#161616";
                  return (
                    <tr key={r.sector} className="pr" style={{borderBottom:`1px solid ${C.border2}`}}>
                      <td style={{padding:"8px 14px",background:bg}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:8,fontSize:13,color:C.text}}>
                          <span style={{width:6,height:6,borderRadius:"50%",background:col,flexShrink:0,display:"inline-block"}}/>{r.sector}
                        </span>
                      </td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",color:C.text,background:bg}}>{r.fund>0?r.fund.toFixed(2)+"%":"—"}</td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",color:C.sub,background:bg}}>{r.bmW>0?r.bmW.toFixed(2)+"%":"—"}</td>
                      <td style={{padding:"8px 14px",textAlign:"right",fontFamily:"monospace",fontWeight:700,color:diffCol,background:bg}}>
                        {r.diff>0?"+":""}{r.diff.toFixed(2)}pp
                      </td>
                    </tr>
                  );
                })
            }
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── TradingView via iframe srcDoc (correct approach) ────────────────────────────
// TradingView blocks dynamic script injection via innerHTML. The fix is srcDoc:
// we put a complete HTML document inside the iframe, where the script executes
// normally as if loaded from a real page.
const TV_SKIP = new Set(["Plural_BDR","PLRRR"]);
const tvSym   = t => `BMFBOVESPA:${t}`;

// Build a complete HTML doc that loads a TV widget script and configures it
function buildWidgetHtml(widgetName, config) {
  const cfgJson = JSON.stringify(config);
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden;}
  .tradingview-widget-container{height:100%;width:100%;}
</style></head>
<body>
  <div class="tradingview-widget-container">
    <div class="tradingview-widget-container__widget" style="height:100%;width:100%;"></div>
    <script type="text/javascript" src="https://s3.tradingview.com/external-embedding/embed-widget-${widgetName}.js" async>
    ${cfgJson}
    <\/script>
  </div>
</body></html>`;
}

function TVChart({ ticker, interval }) {
  const col = SECTOR_COLOR[SECTOR_MAP[ticker] || "Outros"] || "#888";
  const html = useMemo(() => buildWidgetHtml("advanced-chart", {
    symbol: tvSym(ticker),
    width: "100%", height: "100%",
    locale: "pt_BR",
    interval: interval || "D",
    timezone: "America/Sao_Paulo",
    theme: "dark",
    style: "1",
    backgroundColor: "rgba(13,13,13,1)",
    hide_side_toolbar: false,
    allow_symbol_change: false,
    save_image: false,
    studies: ["STD;RSI","STD;MACD"],
    support_host: "https://www.tradingview.com",
  }), [ticker, interval]);

  return (
    <div style={{ background: C.surface, border: `1px solid ${col}66`, borderRadius: 6, overflow: "hidden" }}>
      <div style={{ padding: "10px 16px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 7, height: 7, borderRadius: "50%", background: col }} />
        <span style={{ fontWeight: 700, color: col, fontSize: 14, fontFamily: "monospace" }}>{ticker}</span>
        <span style={{ fontSize: 10, color: C.sub, letterSpacing: "0.06em", textTransform: "uppercase" }}>
          {SECTOR_MAP[ticker] || "—"}
        </span>
        <a href={`https://www.tradingview.com/symbols/${tvSym(ticker)}/`} target="_blank" rel="noopener noreferrer"
          style={{ marginLeft: "auto", fontSize: 10, color: C.muted, textDecoration: "none" }}>
          Abrir no TradingView ↗
        </a>
      </div>
      <iframe
        key={`${ticker}-${interval}`}
        srcDoc={html}
        style={{ width: "100%", height: 460, border: "none", display: "block", background: "transparent" }}
        title={`Chart ${ticker}`}
      />
    </div>
  );
}

function TVMiniCard({ ticker, exp, selected, onClick }) {
  const col = SECTOR_COLOR[SECTOR_MAP[ticker] || "Outros"] || "#888";
  const html = useMemo(() => buildWidgetHtml("mini-symbol-overview", {
    symbol: tvSym(ticker),
    width: "100%", height: "100%",
    locale: "pt_BR",
    dateRange: "1M",
    colorTheme: "dark",
    isTransparent: true,
    autosize: true,
    largeChartUrl: "",
    noTimeScale: true,
    chartOnly: true,
  }), [ticker]);

  return (
    <div
      onClick={onClick}
      style={{
        background: selected ? col + "1c" : C.surface,
        border: `1px solid ${selected ? col : C.border}`,
        borderRadius: 6, cursor: "pointer", overflow: "hidden",
        transition: "all 0.15s", flexShrink: 0,
      }}
    >
      <div style={{ padding: "8px 12px 0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontWeight: 700, color: selected ? col : C.text, fontSize: 12, fontFamily: "monospace" }}>{ticker}</span>
        {exp != null && <span style={{ fontSize: 10, color: C.sub, fontFamily: "monospace" }}>{(exp * 100).toFixed(2)}%</span>}
      </div>
      <div style={{ fontSize: 9, color: C.muted, paddingLeft: 12, paddingBottom: 2, letterSpacing: "0.05em" }}>
        {SECTOR_MAP[ticker] || (exp != null ? "Outros" : "Pesquisa livre")}
      </div>
      <iframe
        key={ticker}
        srcDoc={html}
        style={{ width: "100%", height: 90, border: "none", display: "block", background: "transparent", pointerEvents: "none" }}
        title={`Mini ${ticker}`}
      />
    </div>
  );
}

const INTERVALS = [
  ["1","1m"],["5","5m"],["15","15m"],["60","1h"],["D","1D"],["W","1W"],["M","1M"]
];

function MarketWatchTab({ positions }) {
  const tradeable = useMemo(
    () => positions.filter(p => !TV_SKIP.has(p.ativo)).sort((a, b) => b.exp - a.exp),
    [positions]
  );
  const portfolioSet = useMemo(() => new Set(tradeable.map(p => p.ativo)), [tradeable]);

  // Watchlist persisted in localStorage if available
  const [watchlist, setWatchlist] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("plural_watchlist") || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem("plural_watchlist", JSON.stringify(watchlist)); } catch {}
  }, [watchlist]);

  const [selected, setSelected] = useState(() => tradeable[0]?.ativo || null);
  const [interval, setInterval] = useState("D");
  const [searchInput, setSearchInput] = useState("");
  const [scope, setScope] = useState("portfolio"); // "portfolio" | "watchlist"

  // Free text search submission — accepts any ticker, normalizes input
  const submitSearch = useCallback(() => {
    const t = searchInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!t) return;
    setSelected(t);
    setSearchInput("");
  }, [searchInput]);

  const addToWatchlist = useCallback((ticker) => {
    const t = ticker.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!t || portfolioSet.has(t)) return;
    setWatchlist(prev => prev.includes(t) ? prev : [...prev, t]);
  }, [portfolioSet]);

  const removeFromWatchlist = useCallback((ticker) => {
    setWatchlist(prev => prev.filter(t => t !== ticker));
  }, []);

  const sidebarItems = scope === "portfolio"
    ? tradeable.map(p => ({ ticker: p.ativo, exp: p.exp, fromPortfolio: true }))
    : watchlist.map(t => ({ ticker: t, exp: null, fromPortfolio: false }));

  const selectedInPortfolio = portfolioSet.has(selected);
  const selectedInWatchlist = watchlist.includes(selected);

  return (
    <div>
      {/* Top controls */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
        {/* Free text search */}
        <div style={{ display: "flex", alignItems: "center", gap: 0, border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden", background: C.surface }}>
          <span style={{ padding: "0 10px", color: C.muted, fontSize: 14 }}>⌕</span>
          <input
            value={searchInput}
            onChange={e => setSearchInput(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === "Enter" && submitSearch()}
            placeholder="Digite qualquer ticker (ex: WEGE3, MGLU3, BBAS3)…"
            style={{
              background: "transparent", border: "none",
              padding: "8px 6px", color: C.text, fontSize: 12,
              fontFamily: "monospace", outline: "none", width: 260,
            }}
          />
          <button onClick={submitSearch} style={{
            background: C.accent + "22", border: "none", borderLeft: `1px solid ${C.border}`,
            color: C.accent, padding: "8px 14px", cursor: "pointer", fontSize: 11,
            fontFamily: "inherit", letterSpacing: "0.06em", textTransform: "uppercase", fontWeight: 600,
          }}>
            Carregar
          </button>
        </div>

        {/* Interval */}
        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden" }}>
          {INTERVALS.map(([val, label]) => (
            <button key={val} onClick={() => setInterval(val)} style={{
              background: interval === val ? C.accent + "22" : "transparent",
              border: "none", borderRight: `1px solid ${C.border}`,
              color: interval === val ? C.accent : C.sub,
              fontWeight: interval === val ? 700 : 400,
              padding: "6px 11px", cursor: "pointer", fontSize: 11,
              fontFamily: "monospace", letterSpacing: "0.04em",
            }}>{label}</button>
          ))}
        </div>

        {/* Selected pill + watchlist toggle */}
        {selected && (
          <div style={{
            display: "flex", alignItems: "center", gap: 8,
            background: (SECTOR_COLOR[SECTOR_MAP[selected] || "Outros"] || "#888") + "18",
            border: `1px solid ${(SECTOR_COLOR[SECTOR_MAP[selected] || "Outros"] || "#888")}55`,
            borderRadius: 5, padding: "5px 10px 5px 14px",
          }}>
            <div style={{ width: 6, height: 6, borderRadius: "50%", background: SECTOR_COLOR[SECTOR_MAP[selected] || "Outros"] || "#888" }} />
            <span style={{ fontWeight: 700, color: SECTOR_COLOR[SECTOR_MAP[selected] || "Outros"] || C.text, fontSize: 13, fontFamily: "monospace" }}>
              {selected}
            </span>
            {selectedInPortfolio
              ? <span style={{ fontSize: 9, color: C.positive, border: `1px solid ${C.positive}55`, borderRadius: 3, padding: "1px 6px", letterSpacing: "0.06em" }}>NO PORTFÓLIO</span>
              : selectedInWatchlist
                ? <button onClick={() => removeFromWatchlist(selected)} style={{
                    background: "transparent", border: `1px solid ${C.muted}`, borderRadius: 3,
                    color: C.sub, padding: "1px 8px", cursor: "pointer", fontSize: 10, fontFamily: "inherit",
                  }}>− Remover</button>
                : <button onClick={() => addToWatchlist(selected)} style={{
                    background: C.accent + "22", border: `1px solid ${C.accent}55`, borderRadius: 3,
                    color: C.accent, padding: "1px 8px", cursor: "pointer", fontSize: 10, fontFamily: "inherit", fontWeight: 600,
                  }}>+ Watchlist</button>
            }
          </div>
        )}
      </div>

      {/* Main layout */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 280px", gap: 16, alignItems: "start" }}>
        {/* Chart */}
        <div>
          {selected
            ? <TVChart key={`${selected}-${interval}`} ticker={selected} interval={interval} />
            : <div style={{
                height: 496, display: "flex", alignItems: "center", justifyContent: "center",
                color: C.sub, background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6,
              }}>
                Digite um ticker ou selecione um ativo →
              </div>
          }
        </div>

        {/* Sidebar */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          {/* Scope toggle */}
          <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden", marginBottom: 10 }}>
            {[
              ["portfolio", `Portfólio (${tradeable.length})`],
              ["watchlist", `Watchlist (${watchlist.length})`],
            ].map(([id, label]) => (
              <button key={id} onClick={() => setScope(id)} style={{
                flex: 1, background: scope === id ? C.surface2 : "transparent",
                border: "none", borderRight: id === "portfolio" ? `1px solid ${C.border}` : "none",
                color: scope === id ? C.text : C.sub,
                fontWeight: scope === id ? 600 : 400,
                padding: "7px 10px", cursor: "pointer", fontSize: 11, fontFamily: "inherit",
              }}>{label}</button>
            ))}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 470, overflowY: "auto", paddingRight: 2 }}>
            {sidebarItems.length === 0
              ? <div style={{ color: C.muted, fontSize: 11, textAlign: "center", padding: "30px 10px", fontStyle: "italic" }}>
                  {scope === "watchlist"
                    ? "Watchlist vazia. Pesquise um ticker e clique em + Watchlist para adicionar."
                    : "Sem ativos no portfólio."}
                </div>
              : sidebarItems.map(item => (
                  <TVMiniCard
                    key={item.ticker}
                    ticker={item.ticker}
                    exp={item.exp}
                    selected={selected === item.ticker}
                    onClick={() => setSelected(item.ticker)}
                  />
                ))
            }
          </div>
        </div>
      </div>

      <div style={{ marginTop: 12, fontSize: 10, color: C.muted, fontStyle: "italic", lineHeight: 1.6 }}>
        Gráficos e cotações por{" "}
        <a href="https://www.tradingview.com" target="_blank" rel="noopener noreferrer" style={{ color: C.sub, textDecoration: "none" }}>
          TradingView
        </a>
        {" "}· B3 com eventual atraso fora do pregão · Watchlist salva localmente neste navegador
      </div>
    </div>
  );
}

// ── Performance Tab (Yahoo Finance — sem cadastro, sem key) ────────────────────
// Yahoo Finance: API gratuita pública, sem cadastro. Roteamos via proxy CORS público
// porque o Yahoo bloqueia chamadas cross-origin diretas do browser.
// Endpoint retorna OHLCV completo de 2 anos em uma única chamada por ticker.
const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";
const PERF_SKIP  = new Set(["Plural_BDR","PLRRR"]);

async function yahooFetch(ticker, signal) {
  // Brazilian tickers use .SA suffix on Yahoo
  const url = PROXY + encodeURIComponent(`${YAHOO_BASE}${ticker}.SA?range=2y&interval=1d`);
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error("No data");
  const meta       = result.meta || {};
  const timestamps = result.timestamp || [];
  const closes     = result.indicators?.quote?.[0]?.close || [];
  const hist = timestamps
    .map((ts, i) => ({ date: ts, close: closes[i] }))
    .filter(h => h.close != null && h.close > 0)
    .sort((a, b) => a.date - b.date);
  return {
    price:     meta.regularMarketPrice,
    prevClose: meta.chartPreviousClose,
    hist,
  };
}

function computeChange(hist, current, daysBack) {
  if (!hist || hist.length === 0 || !current) return null;
  const target = hist.length - 1 - daysBack;
  if (target < 0) return null;
  const past = hist[target]?.close;
  if (!past || past <= 0) return null;
  return ((current / past) - 1) * 100;
}

function PerformanceTab({ positions }) {
  const tradeable = useMemo(
    () => positions.filter(p => !PERF_SKIP.has(p.ativo)).sort((a,b) => b.exp - a.exp),
    [positions]
  );

  const [quotes, setQuotes]       = useState({});
  const [status, setStatus]       = useState("idle");
  const [errMsg, setErrMsg]       = useState(null);
  const [progress, setProgress]   = useState({ done: 0, total: 0, failed: 0 });
  const [lastFetch, setLastFetch] = useState(null);
  const [sortF, setSortF]         = useState("exp");
  const [sortD, setSortD]         = useState(-1);

  const loadAll = useCallback(async () => {
    setStatus("loading");
    setErrMsg(null);
    setProgress({ done: 0, total: tradeable.length, failed: 0 });

    const results = {};
    let failed = 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);

    try {
      // Yahoo accepts one ticker per chart call. Batch with Promise.allSettled
      // for parallelism with graceful per-ticker failure.
      const BATCH = 5;
      for (let i = 0; i < tradeable.length; i += BATCH) {
        const batch = tradeable.slice(i, i + BATCH);
        const settled = await Promise.allSettled(
          batch.map(p => yahooFetch(p.ativo, controller.signal))
        );
        settled.forEach((r, idx) => {
          const ticker = batch[idx].ativo;
          if (r.status === "fulfilled") {
            const d = r.value;
            const cur = d.price;
            const prev = d.prevClose;
            const dayPct = (cur && prev) ? ((cur / prev) - 1) * 100 : null;
            const sorted = d.hist;
            const thisYear = new Date().getFullYear();
            const yearStart = sorted.find(h => new Date(h.date * 1000).getFullYear() === thisYear);
            results[ticker] = {
              price:  cur,
              dayPct,
              wkPct:  computeChange(sorted, cur, 5),
              mthPct: computeChange(sorted, cur, 21),
              ytdPct: yearStart && cur ? ((cur / yearStart.close) - 1) * 100 : null,
              y1Pct:  computeChange(sorted, cur, 252),
              y2Pct:  computeChange(sorted, cur, 504),
            };
          } else {
            failed++;
            console.warn(`Failed ${ticker}:`, r.reason?.message);
          }
        });
        setProgress({ done: Math.min(i + BATCH, tradeable.length), total: tradeable.length, failed });
        if (i + BATCH < tradeable.length) await new Promise(r => setTimeout(r, 200));
      }

      clearTimeout(timeout);
      setQuotes(results);
      const okCount = Object.keys(results).length;
      if (okCount === 0) {
        setStatus("error");
        setErrMsg("Yahoo Finance não respondeu. O proxy CORS pode estar temporariamente indisponível.");
      } else {
        setStatus("ok");
        setLastFetch(new Date().toLocaleTimeString("pt-BR", { hour:"2-digit", minute:"2-digit" }));
      }
    } catch (e) {
      clearTimeout(timeout);
      setStatus("error");
      setErrMsg(e?.name === "AbortError" ? "Timeout — Yahoo demorou mais de 90s" : "Erro ao buscar cotações");
    }
  }, [tradeable]);

  useEffect(() => {
    if (tradeable.length > 0) loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSort = (f) => { if (sortF === f) setSortD(d => -d); else { setSortF(f); setSortD(-1); } };

  const rows = useMemo(() => tradeable.map(p => ({
    ativo: p.ativo, exp: p.exp,
    sec: SECTOR_MAP[p.ativo] || "Outros",
    ...(quotes[p.ativo] || {}),
  })), [tradeable, quotes]);

  const sortedRows = useMemo(() => {
    const get = r => sortF === "ativo" ? r.ativo : (r[sortF] == null ? -Infinity : r[sortF]);
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b);
      if (typeof va === "string") return sortD * va.localeCompare(vb);
      return sortD * (va - vb);
    });
  }, [rows, sortF, sortD]);

  const Arr = ({ f }) => sortF === f
    ? <span style={{ color: C.accent, marginLeft: 3, fontSize: 8 }}>{sortD === -1 ? "▼" : "▲"}</span>
    : <span style={{ color: C.muted, marginLeft: 3, fontSize: 8 }}>▼</span>;

  const wAvg = useCallback((field) => {
    let totalW = 0, sum = 0;
    for (const r of rows) {
      if (r[field] != null && r.exp > 0) { sum += r[field] * r.exp; totalW += r.exp; }
    }
    return totalW > 0 ? sum / totalW : null;
  }, [rows]);

  const portfolioPerf = {
    day:  wAvg("dayPct"),
    week: wAvg("wkPct"),
    mth:  wAvg("mthPct"),
    ytd:  wAvg("ytdPct"),
    y1:   wAvg("y1Pct"),
    y2:   wAvg("y2Pct"),
  };

  const fmtPctChg = (v) => {
    if (v == null || isNaN(v)) return <span style={{ color: C.muted }}>—</span>;
    const col = v > 0.01 ? C.positive : v < -0.01 ? C.negative : C.sub;
    const sign = v > 0 ? "+" : "";
    return <span style={{ color: col, fontWeight: 600 }}>{sign}{v.toFixed(2)}%</span>;
  };
  const fmtPrice = (v) => v == null ? "—" : "R$ " + v.toFixed(2);

  return (
    <div>
      {/* Top bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          background: C.surface, border: `1px solid ${status === "ok" ? C.positive : status === "error" ? C.negative : C.border}`,
          borderRadius: 5, padding: "7px 14px",
        }}>
          {status === "loading"
            ? <div style={{ width: 8, height: 8, border: `1.5px solid ${C.accent}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
            : <div style={{ width: 8, height: 8, borderRadius: "50%", background: status === "ok" ? C.positive : status === "error" ? C.negative : C.muted }} />
          }
          <span style={{ fontSize: 11, color: C.sub, letterSpacing: "0.06em", textTransform: "uppercase" }}>
            {status === "loading" && `Buscando ${progress.done}/${progress.total} no Yahoo…`}
            {status === "ok" && `${Object.keys(quotes).length}/${tradeable.length} ativos · ${lastFetch}${progress.failed > 0 ? ` · ${progress.failed} falhas` : ""}`}
            {status === "error" && (errMsg || "Erro")}
            {status === "idle" && "Yahoo Finance"}
          </span>
        </div>

        <button onClick={loadAll} disabled={status === "loading"} style={{
          background: status === "error" ? C.negative + "18" : "transparent",
          border: `1px solid ${status === "error" ? C.negative : C.muted}`,
          borderRadius: 5, color: status === "error" ? C.negative : status === "loading" ? C.muted : C.sub,
          padding: "6px 14px", cursor: status === "loading" ? "not-allowed" : "pointer", fontSize: 11,
          fontFamily: "inherit", letterSpacing: "0.04em", fontWeight: 500,
        }}>
          ↺ {status === "error" ? "Tentar novamente" : "Atualizar"}
        </button>

        <span style={{ fontSize: 10, color: C.muted, fontStyle: "italic", marginLeft: "auto" }}>
          Yahoo Finance · sem cadastro · delay 15-20 min
        </span>
      </div>

      {/* Portfolio aggregate */}
      {status === "ok" && Object.keys(quotes).length > 0 && (
        <div style={{
          background: C.surface, border: `1px solid ${C.accent}55`, borderRadius: 6,
          padding: "12px 18px", marginBottom: 14,
          display: "grid", gridTemplateColumns: "1fr repeat(6,minmax(70px,1fr))",
          alignItems: "center", gap: 14,
        }}>
          <div>
            <div style={{ fontSize: 9, letterSpacing: "0.18em", color: C.sub, textTransform: "uppercase" }}>Portfólio · retorno ponderado</div>
            <div style={{ fontSize: 13, color: C.accent, fontWeight: 700, marginTop: 2 }}>Média ponderada por exposição</div>
          </div>
          {[
            ["Dia", portfolioPerf.day], ["Sem", portfolioPerf.week], ["Mês", portfolioPerf.mth],
            ["YTD", portfolioPerf.ytd], ["12m", portfolioPerf.y1], ["24m", portfolioPerf.y2],
          ].map(([label, val]) => (
            <div key={label} style={{ textAlign: "right" }}>
              <div style={{ fontSize: 9, color: C.muted, letterSpacing: "0.1em", textTransform: "uppercase" }}>{label}</div>
              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2, fontFamily: "monospace" }}>{fmtPctChg(val)}</div>
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ background: C.surface2, borderBottom: `1px solid ${C.border}` }}>
              {[
                { l: "Ativo",  f: "ativo",  a: "left" },
                { l: "Setor",  f: null,     a: "left" },
                { l: "Exp",    f: "exp",    a: "right" },
                { l: "Preço",  f: "price",  a: "right" },
                { l: "Dia",    f: "dayPct", a: "right" },
                { l: "Sem",    f: "wkPct",  a: "right" },
                { l: "Mês",    f: "mthPct", a: "right" },
                { l: "YTD",    f: "ytdPct", a: "right" },
                { l: "12m",    f: "y1Pct",  a: "right" },
                { l: "24m",    f: "y2Pct",  a: "right" },
              ].map(({ l, f, a }) => (
                <th key={l} onClick={f ? () => handleSort(f) : undefined}
                  style={{
                    padding: "10px 12px", textAlign: a, fontSize: 9,
                    letterSpacing: "0.12em", textTransform: "uppercase",
                    color: C.sub, fontWeight: 600,
                    cursor: f ? "pointer" : "default", userSelect: "none",
                  }}>
                  {l}{f && <Arr f={f} />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((r, i) => {
              const col = SECTOR_COLOR[r.sec] || "#555";
              const bg  = i % 2 === 0 ? C.surface : "#161616";
              const hasData = r.price != null;
              return (
                <tr key={r.ativo} className="pr" style={{ borderBottom: `1px solid ${C.border2}` }}>
                  <td style={{ padding: "8px 12px", background: bg }}>
                    <span style={{ fontWeight: 700, color: col, fontSize: 13, fontFamily: "monospace" }}>{r.ativo}</span>
                    {!hasData && status === "ok" && (
                      <span style={{ marginLeft: 8, fontSize: 9, color: C.muted, fontStyle: "italic" }}>sem dados</span>
                    )}
                  </td>
                  <td style={{ padding: "8px 12px", background: bg }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10, color: C.sub }}>
                      <span style={{ width: 5, height: 5, borderRadius: "50%", background: col, flexShrink: 0, display: "inline-block" }} />
                      {r.sec}
                    </span>
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", color: C.sub, background: bg }}>
                    {(r.exp * 100).toFixed(2)}%
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", color: hasData ? C.text : C.muted, background: bg, fontWeight: 600 }}>
                    {fmtPrice(r.price)}
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.dayPct)}</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.wkPct)}</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.mthPct)}</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.ytdPct)}</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.y1Pct)}</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", background: bg }}>{fmtPctChg(r.y2Pct)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: 12, fontSize: 10, color: C.muted, fontStyle: "italic", lineHeight: 1.6 }}>
        Cotações via Yahoo Finance (não-oficial) · Dados com delay de 15-20 min para B3 ·
        Variações calculadas a partir de fechamentos diários (Sem ≈ 5d, Mês ≈ 21d, 12m ≈ 252d, 24m ≈ 504d)
      </div>
    </div>
  );
}

// ── News Tab (RSS aggregation, no key, no signup) ──────────────────────────────
// Strategy: aggregate RSS feeds from Brazilian + global financial sources.
// RSS is free, public, and unlimited. We route through the CORS proxy used elsewhere.
// Filter relevance by matching ticker codes, sector keywords, and macro topics.

const NEWS_FEEDS = [
  // ── Brasil — mercado financeiro ────────────────────────────────────────────
  { name: "InfoMoney — Mercados",   url: "https://www.infomoney.com.br/mercados/feed/",            region: "BR", category: "Mercado" },
  { name: "InfoMoney — Negócios",   url: "https://www.infomoney.com.br/negocios/feed/",            region: "BR", category: "Empresas" },
  { name: "InfoMoney — Economia",   url: "https://www.infomoney.com.br/economia/feed/",            region: "BR", category: "Macro" },
  { name: "InfoMoney — Política",   url: "https://www.infomoney.com.br/politica/feed/",            region: "BR", category: "Política" },
  { name: "Valor Econômico",        url: "https://valor.globo.com/rss/feed/financas.xml",          region: "BR", category: "Mercado" },
  { name: "Folha — Mercado",        url: "https://feeds.folha.uol.com.br/mercado/rss091.xml",      region: "BR", category: "Mercado" },
  { name: "Estadão — Economia",     url: "https://www.estadao.com.br/arc/outboundfeeds/rss/section/economia/?outputType=xml",  region: "BR", category: "Macro" },
  { name: "Brazil Journal",          url: "https://braziljournal.com/feed/",                       region: "BR", category: "Mercado" },
  // ── Internacional ─────────────────────────────────────────────────────────
  { name: "Reuters — Markets",      url: "https://www.reutersagency.com/feed/?best-sectors=markets&post_type=best",  region: "WW", category: "Mercado" },
  { name: "FT — Markets",           url: "https://www.ft.com/markets?format=rss",                  region: "WW", category: "Mercado" },
  { name: "MarketWatch — Top",      url: "https://feeds.content.dowjones.io/public/rss/mw_topstories", region: "US", category: "Mercado" },
  { name: "WSJ — Markets",          url: "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", region: "US", category: "Mercado" },
];

// Sector → matching keywords (used for relevance scoring)
const SECTOR_KEYWORDS = {
  "Financeiro":        ["banco", "selic", "juros", "spread", "crédito", "fintech"],
  "Petróleo & Gás":   ["petróleo", "petrolífera", "brent", "wti", "óleo", "gás natural", "refinaria", "petrobras", "opep"],
  "Mineração":         ["mineração", "minério", "ferro", "cobre", "níquel", "vale", "siderurgia"],
  "Energia Elétrica": ["energia elétrica", "geração", "transmissão", "distribuidora", "tarifa", "aneel", "leilão", "ons"],
  "Saneamento":        ["saneamento", "água", "esgoto", "marco do saneamento"],
  "Bolsa & Mercados":  ["b3", "ibovespa", "bovespa", "pregão", "negociações"],
  "Papel & Celulose":  ["celulose", "papel", "florestal", "fibra"],
  "Concessões":        ["rodovia", "concessão", "pedágio", "infraestrutura"],
  "Shoppings":         ["shopping", "varejo", "consumo"],
  "Telecom":           ["telecom", "telefonia", "5g", "fibra óptica", "anatel"],
};

// Macro / political / fiscal topics that always matter
const MACRO_KEYWORDS = [
  "selic", "copom", "ipca", "inflação", "fed", "powell", "fmi",
  "fiscal", "tesouro", "dívida pública", "arcabouço", "câmbio", "dólar",
  "lula", "congresso", "stf", "reforma", "tributária", "imposto",
  "trump", "biden", "tarifa", "guerra comercial", "china", "ucrânia",
  "petróleo", "commodities", "treasury", "yield",
  "pib", "desemprego", "indústria",
];

const NEWS_REGIONS = [
  { id: "all", label: "Todas" },
  { id: "BR",  label: "Brasil" },
  { id: "US",  label: "EUA" },
  { id: "WW",  label: "Mundo" },
];

const NEWS_CATEGORIES = [
  { id: "all",       label: "Todas" },
  { id: "portfolio", label: "Carteira" },  // matches portfolio tickers/sectors
  { id: "Mercado",   label: "Mercado" },
  { id: "Empresas",  label: "Empresas" },
  { id: "Macro",     label: "Macro" },
  { id: "Política",  label: "Política" },
];

async function fetchRSS(feed, signal) {
  const url = PROXY + encodeURIComponent(feed.url);
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, "text/xml");

  // Handle both RSS 2.0 (<item>) and Atom (<entry>)
  const items = xml.querySelectorAll("item, entry");
  const articles = [];
  items.forEach(item => {
    const title = item.querySelector("title")?.textContent?.trim() || "";
    const link  = item.querySelector("link")?.getAttribute("href")
               || item.querySelector("link")?.textContent?.trim()
               || "";
    const pubDate = item.querySelector("pubDate, published, updated")?.textContent?.trim() || "";
    const desc = item.querySelector("description, summary, content")?.textContent?.trim() || "";
    if (title && link) {
      articles.push({
        title,
        link,
        pubDate: pubDate ? new Date(pubDate).getTime() : Date.now(),
        desc: desc.replace(/<[^>]+>/g, "").slice(0, 240),
        source: feed.name,
        region: feed.region,
        category: feed.category,
      });
    }
  });
  return articles;
}

// Score article relevance against portfolio
function scoreArticle(article, tickers, sectorsInPortfolio) {
  const haystack = (article.title + " " + article.desc).toLowerCase();
  let score = 0;
  const matches = [];

  // Ticker mentions = strong signal
  for (const t of tickers) {
    const lt = t.toLowerCase();
    if (haystack.includes(lt)) {
      score += 10;
      matches.push(t);
    }
  }

  // Sector keywords from portfolio sectors
  for (const sector of sectorsInPortfolio) {
    const keywords = SECTOR_KEYWORDS[sector] || [];
    for (const kw of keywords) {
      if (haystack.includes(kw)) {
        score += 3;
        if (!matches.includes(sector)) matches.push(sector);
        break;
      }
    }
  }

  // Macro relevance
  for (const kw of MACRO_KEYWORDS) {
    if (haystack.includes(kw)) {
      score += 1;
      break;
    }
  }

  return { score, matches };
}

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1)  return "agora";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7)  return `${d}d`;
  return new Date(ts).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function NewsTab({ positions }) {
  const tickers = useMemo(
    () => positions.filter(p => p.exp > 0.005).map(p => p.ativo).filter(t => !/^(Plural_BDR|PLRRR)$/i.test(t)),
    [positions]
  );
  const sectorsInPortfolio = useMemo(
    () => [...new Set(positions.map(p => SECTOR_MAP[p.ativo]).filter(Boolean))],
    [positions]
  );

  const [articles, setArticles] = useState([]);
  const [status, setStatus]     = useState("idle");
  const [errMsg, setErrMsg]     = useState(null);
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0 });
  const [lastFetch, setLastFetch] = useState(null);

  const [filterRegion, setFilterRegion]   = useState("all");
  const [filterCat, setFilterCat]         = useState("all");
  const [filterSource, setFilterSource]   = useState("all");
  const [searchTerm, setSearchTerm]       = useState("");
  const [maxItems, setMaxItems]           = useState(40);

  const loadAll = useCallback(async () => {
    setStatus("loading");
    setErrMsg(null);
    setProgress({ done: 0, total: NEWS_FEEDS.length, failed: 0 });

    const all = [];
    let failed = 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);

    try {
      const settled = await Promise.allSettled(
        NEWS_FEEDS.map(async feed => {
          const items = await fetchRSS(feed, controller.signal);
          setProgress(p => ({ ...p, done: p.done + 1 }));
          return items;
        })
      );
      settled.forEach(r => {
        if (r.status === "fulfilled") all.push(...r.value);
        else failed++;
      });

      clearTimeout(timeout);
      // Score and dedupe
      const seen = new Set();
      const scored = [];
      for (const a of all) {
        const key = a.title.toLowerCase().slice(0, 80);
        if (seen.has(key)) continue;
        seen.add(key);
        const { score, matches } = scoreArticle(a, tickers, sectorsInPortfolio);
        scored.push({ ...a, score, matches });
      }
      // Sort by recency primarily, but boost high-score articles to top
      scored.sort((a, b) => {
        // Combined: score weight + recency weight
        const aWeight = a.score * 86400000 + a.pubDate;  // 1 score point ≈ 1 day
        const bWeight = b.score * 86400000 + b.pubDate;
        return bWeight - aWeight;
      });

      setArticles(scored);
      setProgress(p => ({ ...p, failed }));
      if (scored.length === 0) {
        setStatus("error");
        setErrMsg("Nenhuma notícia retornada. O proxy CORS pode estar com problemas.");
      } else {
        setStatus("ok");
        setLastFetch(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
      }
    } catch (e) {
      clearTimeout(timeout);
      setStatus("error");
      setErrMsg(e?.name === "AbortError" ? "Timeout (60s)" : "Erro ao buscar notícias");
    }
  }, [tickers, sectorsInPortfolio]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    return articles.filter(a => {
      if (filterRegion !== "all" && a.region !== filterRegion) return false;
      if (filterCat === "portfolio") {
        if (!a.matches || a.matches.length === 0) return false;
      } else if (filterCat !== "all" && a.category !== filterCat) {
        return false;
      }
      if (filterSource !== "all" && a.source !== filterSource) return false;
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        if (!a.title.toLowerCase().includes(q) && !a.desc.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [articles, filterRegion, filterCat, filterSource, searchTerm]);

  const sources = useMemo(() => [...new Set(articles.map(a => a.source))].sort(), [articles]);
  const portfolioMatches = articles.filter(a => a.matches && a.matches.length > 0).length;

  return (
    <div>
      {/* Top status bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          background: C.surface, border: `1px solid ${status === "ok" ? C.positive : status === "error" ? C.negative : C.border}`,
          borderRadius: 5, padding: "7px 14px",
        }}>
          {status === "loading"
            ? <div style={{ width: 8, height: 8, border: `1.5px solid ${C.accent}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
            : <div style={{ width: 8, height: 8, borderRadius: "50%", background: status === "ok" ? C.positive : status === "error" ? C.negative : C.muted }} />
          }
          <span style={{ fontSize: 11, color: C.sub, letterSpacing: "0.06em", textTransform: "uppercase" }}>
            {status === "loading" && `Buscando ${progress.done}/${progress.total} fontes…`}
            {status === "ok" && `${articles.length} notícias · ${portfolioMatches} relevantes para a carteira · ${lastFetch}${progress.failed > 0 ? ` · ${progress.failed} feeds offline` : ""}`}
            {status === "error" && (errMsg || "Erro")}
            {status === "idle" && "Aguardando"}
          </span>
        </div>
        <button onClick={loadAll} disabled={status === "loading"} style={{
          background: status === "error" ? C.negative + "18" : "transparent",
          border: `1px solid ${status === "error" ? C.negative : C.muted}`,
          borderRadius: 5, color: status === "error" ? C.negative : status === "loading" ? C.muted : C.sub,
          padding: "6px 14px", cursor: status === "loading" ? "not-allowed" : "pointer", fontSize: 11,
          fontFamily: "inherit", letterSpacing: "0.04em",
        }}>
          ↺ Atualizar
        </button>
      </div>

      {/* Filters */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        {/* Region */}
        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden" }}>
          {NEWS_REGIONS.map(r => (
            <button key={r.id} onClick={() => setFilterRegion(r.id)} style={{
              background: filterRegion === r.id ? C.accent + "22" : "transparent",
              border: "none", borderRight: `1px solid ${C.border}`,
              color: filterRegion === r.id ? C.accent : C.sub,
              fontWeight: filterRegion === r.id ? 600 : 400,
              padding: "6px 14px", cursor: "pointer", fontSize: 11, fontFamily: "inherit",
              letterSpacing: "0.04em",
            }}>{r.label}</button>
          ))}
        </div>

        {/* Category */}
        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden" }}>
          {NEWS_CATEGORIES.map(c => (
            <button key={c.id} onClick={() => setFilterCat(c.id)} style={{
              background: filterCat === c.id ? (c.id === "portfolio" ? C.positive + "22" : C.accent + "22") : "transparent",
              border: "none", borderRight: `1px solid ${C.border}`,
              color: filterCat === c.id ? (c.id === "portfolio" ? C.positive : C.accent) : C.sub,
              fontWeight: filterCat === c.id ? 600 : 400,
              padding: "6px 14px", cursor: "pointer", fontSize: 11, fontFamily: "inherit",
              letterSpacing: "0.04em",
            }}>{c.label}{c.id === "portfolio" && portfolioMatches > 0 && <span style={{ marginLeft: 5, fontSize: 9 }}>({portfolioMatches})</span>}</button>
          ))}
        </div>

        {/* Source */}
        <select value={filterSource} onChange={e => setFilterSource(e.target.value)} style={{
          background: C.surface, border: `1px solid ${C.border}`, borderRadius: 5,
          color: C.sub, padding: "6px 10px", fontSize: 11, fontFamily: "inherit", outline: "none",
        }}>
          <option value="all">Todas as fontes</option>
          {sources.map(s => <option key={s} value={s}>{s}</option>)}
        </select>

        {/* Search */}
        <div style={{ display: "flex", alignItems: "center", border: `1px solid ${C.border}`, borderRadius: 5, background: C.surface }}>
          <span style={{ padding: "0 10px", color: C.muted, fontSize: 13 }}>⌕</span>
          <input value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
            placeholder="Buscar termo..." style={{
              background: "transparent", border: "none", padding: "7px 10px 7px 0",
              color: C.text, fontSize: 11, outline: "none", width: 180, fontFamily: "inherit",
            }}/>
        </div>

        <span style={{ marginLeft: "auto", fontSize: 10, color: C.muted, fontFamily: "monospace" }}>
          {filtered.length} de {articles.length}
        </span>
      </div>

      {/* Article list */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {filtered.slice(0, maxItems).map((a, i) => {
          const isPortfolioRelevant = a.matches && a.matches.length > 0;
          const accentCol = isPortfolioRelevant ? C.positive : a.region === "BR" ? C.accent : C.sub;
          return (
            <a
              key={`${a.link}-${i}`}
              href={a.link}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "block",
                background: C.surface,
                border: `1px solid ${isPortfolioRelevant ? C.positive + "44" : C.border}`,
                borderLeft: `3px solid ${accentCol}`,
                borderRadius: 5,
                padding: "12px 16px",
                textDecoration: "none",
                transition: "background 0.15s, border-color 0.15s",
              }}
              onMouseEnter={e => e.currentTarget.style.background = C.surface2}
              onMouseLeave={e => e.currentTarget.style.background = C.surface}
            >
              {/* Header line */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5, flexWrap: "wrap" }}>
                <span style={{
                  fontSize: 9, letterSpacing: "0.1em", textTransform: "uppercase",
                  color: a.region === "BR" ? C.accent : a.region === "US" ? C.ibov : C.sub,
                  fontWeight: 700,
                }}>
                  {a.region === "BR" ? "🇧🇷 BR" : a.region === "US" ? "🇺🇸 US" : "🌐 WW"}
                </span>
                <span style={{ fontSize: 9, color: C.muted }}>·</span>
                <span style={{ fontSize: 10, color: C.sub, fontWeight: 500 }}>{a.source}</span>
                <span style={{ fontSize: 9, color: C.muted }}>·</span>
                <span style={{ fontSize: 10, color: C.muted, fontFamily: "monospace" }}>{timeAgo(a.pubDate)}</span>
                <span style={{
                  fontSize: 9, color: C.muted, border: `1px solid ${C.muted}`, borderRadius: 3,
                  padding: "0 5px", letterSpacing: "0.06em",
                }}>{a.category}</span>

                {/* Portfolio match tags */}
                {isPortfolioRelevant && a.matches.slice(0, 3).map(m => {
                  const isTicker = tickers.includes(m);
                  const tagCol = isTicker ? (SECTOR_COLOR[SECTOR_MAP[m] || "Outros"] || C.positive) : C.positive;
                  return (
                    <span key={m} style={{
                      fontSize: 9, fontWeight: 700,
                      color: tagCol, background: tagCol + "18",
                      border: `1px solid ${tagCol}55`, borderRadius: 3,
                      padding: "1px 6px", letterSpacing: "0.04em",
                      fontFamily: isTicker ? "monospace" : "inherit",
                    }}>
                      {isTicker ? m : `📍 ${m}`}
                    </span>
                  );
                })}
              </div>

              {/* Title */}
              <div style={{
                fontSize: 14, color: C.text, fontWeight: 600,
                lineHeight: 1.4, marginBottom: 4,
              }}>
                {a.title}
              </div>

              {/* Description */}
              {a.desc && (
                <div style={{ fontSize: 11, color: C.sub, lineHeight: 1.5 }}>
                  {a.desc}{a.desc.length >= 240 ? "…" : ""}
                </div>
              )}
            </a>
          );
        })}

        {filtered.length === 0 && status === "ok" && (
          <div style={{
            background: C.surface, border: `1px solid ${C.border}`, borderRadius: 5,
            padding: 30, textAlign: "center", color: C.muted, fontSize: 13,
          }}>
            Nenhuma notícia corresponde aos filtros atuais
          </div>
        )}

        {filtered.length > maxItems && (
          <button onClick={() => setMaxItems(n => n + 40)} style={{
            background: "transparent", border: `1px solid ${C.muted}`, borderRadius: 5,
            color: C.sub, padding: "10px", cursor: "pointer", fontSize: 11,
            fontFamily: "inherit", marginTop: 4,
          }}>
            + {filtered.length - maxItems} notícias restantes
          </button>
        )}
      </div>

      <div style={{ marginTop: 14, fontSize: 10, color: C.muted, fontStyle: "italic", lineHeight: 1.6 }}>
        Agregação de feeds RSS públicos · {NEWS_FEEDS.length} fontes ·
        Notícias marcadas com <span style={{ color: C.positive, fontWeight: 600 }}>borda verde</span> mencionam ativos ou setores da carteira ·
        Cliques abrem em nova aba na fonte original
      </div>
    </div>
  );
}

// ── Stock Guide Tab (Status Invest scraping) ───────────────────────────────────
// Status Invest has the richest fundamentals coverage for B3 stocks publicly available.
// Strategy: fetch each ticker's HTML page, parse multiples from data-* attributes
// and structured DOM elements. Routed via the CORS proxy.
//
// Caveats accepted:
// 1. Cloudflare may occasionally block — we handle gracefully with per-ticker fallbacks
// 2. HTML structure can change — we extract via multiple selector patterns for resilience
// 3. Slower than JSON APIs (~1.5s per ticker) — we batch to balance speed vs blocks
const SI_BASE = "https://statusinvest.com.br/acoes/";
const SG_SKIP = new Set(["Plural_BDR","PLRRR","XPBR31"]);

// Parse a Brazilian-formatted number string. Handles:
//   "12,34"      → 12.34
//   "1.234,56"   → 1234.56
//   "12,34%"     → 12.34
//   "-"          → null
//   "12.34 B"    → 12340000000  (some figures are abbreviated)
function parseBR(str) {
  if (!str || typeof str !== "string") return null;
  let s = str.trim();
  if (!s || s === "-" || s === "—" || s.toLowerCase() === "n/a") return null;

  // Detect suffix multipliers
  let multiplier = 1;
  if (/B\b/i.test(s)) multiplier = 1e9;
  else if (/M\b/i.test(s)) multiplier = 1e6;
  else if (/K\b/i.test(s)) multiplier = 1e3;

  // Strip non-numeric except comma, dot, minus
  s = s.replace(/[^0-9,.\-]/g, "");
  // BR locale: thousands "." → remove; decimal "," → "."
  if (s.indexOf(",") !== -1) {
    s = s.replace(/\./g, "").replace(",", ".");
  }
  const v = parseFloat(s);
  if (isNaN(v)) return null;
  return v * multiplier;
}

async function fetchStatusInvest(ticker, signal) {
  const target = SI_BASE + ticker.toLowerCase();
  const url = PROXY + encodeURIComponent(target);
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();

  // Cloudflare challenge detection
  if (html.length < 5000 || html.includes("Just a moment") || html.includes("cf-browser-verification")) {
    throw new Error("Bloqueado por Cloudflare");
  }

  // Status Invest embeds the bulk of indicators inside <strong class="value"> tags
  // adjacent to <h3 class="title"> labels. We use regex over the HTML for robustness
  // against minor structure changes (vs. brittle DOMParser path navigation).
  const result = {};

  // Helper: locate label, extract the value strong following it
  function extractByLabel(label) {
    // Match either: <h3 class="title">LABEL</h3> ... <strong class="value">VAL</strong>
    // OR data-tooltip variant. Use lazy match across newlines.
    const labelEsc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`<h3[^>]*>\\s*${labelEsc}\\s*</h3>[\\s\\S]{0,500}?<strong[^>]*class="[^"]*value[^"]*"[^>]*>\\s*([^<]+?)\\s*</strong>`, "i"),
      new RegExp(`<span[^>]*title="${labelEsc}"[^>]*>[\\s\\S]{0,500}?<strong[^>]*class="[^"]*value[^"]*"[^>]*>\\s*([^<]+?)\\s*</strong>`, "i"),
      new RegExp(`title="${labelEsc}"[^>]*>[\\s\\S]{0,300}?<strong[^>]*>\\s*([^<]+?)\\s*</strong>`, "i"),
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) return parseBR(m[1]);
    }
    return null;
  }

  // Price (top of page)
  const priceMatch = html.match(/<strong[^>]*class="[^"]*value[^"]*"[^>]*>\s*R\$\s*([\d.,]+)\s*<\/strong>/i)
                  || html.match(/<strong[^>]*data-value="([\d.,]+)"[^>]*>\s*R\$/i);
  if (priceMatch) result.price = parseBR(priceMatch[1]);

  // Valuation
  result.pe         = extractByLabel("P/L");
  result.pvpa       = extractByLabel("P/VP");
  result.psales     = extractByLabel("P/RECEITA \\(PSR\\)") || extractByLabel("P/Receita");
  result.evEbit     = extractByLabel("EV/EBIT");
  result.evEbitda   = extractByLabel("EV/EBITDA");
  result.pAtivos    = extractByLabel("P/ATIVOS") || extractByLabel("P/Ativos");
  result.pAtivCirc  = extractByLabel("P/ATIVO CIRC. LIQ") || extractByLabel("P/Ativo Circ. Liq.");

  // Yields & dividends
  result.divYield   = extractByLabel("DY") || extractByLabel("Dividend Yield");
  result.payout     = extractByLabel("PAYOUT");

  // Profitability
  result.roe        = extractByLabel("ROE");
  result.roa        = extractByLabel("ROA");
  result.roic       = extractByLabel("ROIC");
  result.margBruta  = extractByLabel("MARGEM BRUTA") || extractByLabel("M. Bruta");
  result.margEbit   = extractByLabel("MARGEM EBIT")  || extractByLabel("M. EBIT");
  result.margLiq    = extractByLabel("MARGEM LÍQUIDA") || extractByLabel("M. Líquida");

  // Leverage
  result.divLiqEbitda = extractByLabel("DÍV. LÍQUIDA/EBITDA") || extractByLabel("Dív. Líq./EBITDA");
  result.divLiqPL     = extractByLabel("DÍV. LÍQUIDA/PL")     || extractByLabel("Dív. Líq./PL");
  result.liqCorr      = extractByLabel("LIQ. CORRENTE")        || extractByLabel("Liq. Corrente");

  // Growth (Status Invest shows CAGR rec/lucro)
  result.cagrRec    = extractByLabel("CAGR RECEITAS 5 ANOS") || extractByLabel("CAGR Receitas");
  result.cagrLucros = extractByLabel("CAGR LUCROS 5 ANOS")   || extractByLabel("CAGR Lucros");

  // Market cap
  result.marketCap  = extractByLabel("VALOR DE MERCADO") || extractByLabel("Valor de Mercado");

  // Sanity check: if we got NOTHING, treat as failure
  const populated = Object.values(result).filter(v => v != null).length;
  if (populated < 3) {
    throw new Error(`Parser falhou (${populated} campos)`);
  }
  return result;
}

const fmtMult = (v) => v == null || isNaN(v) ? "—" : v.toFixed(1) + "x";
const fmtPct  = (v, d = 1) => v == null || isNaN(v) ? "—" : v.toFixed(d) + "%";
const fmtMcap = (v) => {
  if (v == null) return "—";
  if (v >= 1e12) return "R$ " + (v/1e12).toFixed(2) + "T";
  if (v >= 1e9)  return "R$ " + (v/1e9).toFixed(1) + "B";
  if (v >= 1e6)  return "R$ " + (v/1e6).toFixed(0) + "M";
  return "R$ " + Math.round(v);
};

function colorVsMedian(v, median, lowerIsBetter = true) {
  if (v == null || median == null) return C.text;
  if (lowerIsBetter) {
    if (v < median * 0.85) return C.positive;
    if (v > median * 1.15) return C.negative;
  } else {
    if (v > median * 1.15) return C.positive;
    if (v < median * 0.85) return C.negative;
  }
  return C.text;
}

function StockGuideTab({ positions }) {
  const tradeable = useMemo(
    () => positions.filter(p => !SG_SKIP.has(p.ativo)).sort((a, b) => b.exp - a.exp),
    [positions]
  );

  const [data, setData]         = useState({});
  const [status, setStatus]     = useState("idle");
  const [errMsg, setErrMsg]     = useState(null);
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0, blocked: 0 });
  const [lastFetch, setLastFetch] = useState(null);
  const [view, setView]         = useState("valuation");
  const [sortF, setSortF]       = useState("exp");
  const [sortD, setSortD]       = useState(-1);

  const loadAll = useCallback(async () => {
    setStatus("loading");
    setErrMsg(null);
    setProgress({ done: 0, total: tradeable.length, failed: 0, blocked: 0 });

    const results = {};
    let failed = 0, blocked = 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180000);

    try {
      // Smaller batch + small delay between batches to reduce Cloudflare suspicion
      const BATCH = 3;
      for (let i = 0; i < tradeable.length; i += BATCH) {
        const batch = tradeable.slice(i, i + BATCH);
        const settled = await Promise.allSettled(
          batch.map(p => fetchStatusInvest(p.ativo, controller.signal))
        );
        settled.forEach((r, idx) => {
          const ticker = batch[idx].ativo;
          if (r.status === "fulfilled") {
            results[ticker] = r.value;
          } else {
            failed++;
            const msg = r.reason?.message || "";
            if (msg.includes("Cloudflare")) blocked++;
            console.warn(`SI failed for ${ticker}:`, msg);
          }
        });
        setProgress({ done: Math.min(i + BATCH, tradeable.length), total: tradeable.length, failed, blocked });
        if (i + BATCH < tradeable.length) await new Promise(r => setTimeout(r, 600));
      }

      clearTimeout(timeout);
      setData(results);
      const okCount = Object.keys(results).length;
      if (okCount === 0) {
        setStatus("error");
        setErrMsg(blocked > 0
          ? "Status Invest bloqueou todas as requisições (Cloudflare). Tente novamente em alguns minutos."
          : "Status Invest não respondeu.");
      } else {
        setStatus("ok");
        setLastFetch(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
      }
    } catch (e) {
      clearTimeout(timeout);
      setStatus("error");
      setErrMsg(e?.name === "AbortError" ? "Timeout (180s)" : "Erro: " + (e?.message || ""));
    }
  }, [tradeable]);

  useEffect(() => {
    if (tradeable.length > 0) loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = useMemo(() => tradeable.map(p => ({
    ativo: p.ativo,
    exp: p.exp,
    sec: SECTOR_MAP[p.ativo] || "Outros",
    ...(data[p.ativo] || {}),
  })), [tradeable, data]);

  const median = useCallback((field) => {
    const vals = rows.map(r => r[field]).filter(v => v != null && !isNaN(v) && isFinite(v));
    if (vals.length === 0) return null;
    vals.sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  }, [rows]);

  const handleSort = (f) => { if (sortF === f) setSortD(d => -d); else { setSortF(f); setSortD(-1); } };

  const sortedRows = useMemo(() => {
    const get = r => sortF === "ativo" ? r.ativo : (r[sortF] == null ? -Infinity : r[sortF]);
    return [...rows].sort((a, b) => {
      const va = get(a), vb = get(b);
      if (typeof va === "string") return sortD * va.localeCompare(vb);
      return sortD * (va - vb);
    });
  }, [rows, sortF, sortD]);

  const Arr = ({ f }) => sortF === f
    ? <span style={{ color: C.accent, marginLeft: 3, fontSize: 8 }}>{sortD === -1 ? "▼" : "▲"}</span>
    : <span style={{ color: C.muted, marginLeft: 3, fontSize: 8 }}>▼</span>;

  const VIEWS = {
    valuation: {
      label: "Valuation",
      cols: [
        { l: "P/L",         f: "pe",         fmt: fmtMult, lowerBetter: true },
        { l: "P/VP",        f: "pvpa",       fmt: fmtMult, lowerBetter: true },
        { l: "P/Sales",     f: "psales",     fmt: fmtMult, lowerBetter: true },
        { l: "EV/EBITDA",   f: "evEbitda",   fmt: fmtMult, lowerBetter: true },
        { l: "EV/EBIT",     f: "evEbit",     fmt: fmtMult, lowerBetter: true },
        { l: "Div Yield",   f: "divYield",   fmt: v => fmtPct(v, 2), lowerBetter: false },
        { l: "Payout",      f: "payout",     fmt: v => fmtPct(v, 1), lowerBetter: null },
      ],
    },
    profitability: {
      label: "Rentabilidade",
      cols: [
        { l: "ROE",          f: "roe",        fmt: fmtPct, lowerBetter: false },
        { l: "ROIC",         f: "roic",       fmt: fmtPct, lowerBetter: false },
        { l: "ROA",          f: "roa",        fmt: fmtPct, lowerBetter: false },
        { l: "M. Bruta",     f: "margBruta",  fmt: fmtPct, lowerBetter: false },
        { l: "M. EBIT",      f: "margEbit",   fmt: fmtPct, lowerBetter: false },
        { l: "M. Líquida",   f: "margLiq",    fmt: fmtPct, lowerBetter: false },
      ],
    },
    growth: {
      label: "Crescimento",
      cols: [
        { l: "CAGR Rec. 5a",   f: "cagrRec",    fmt: fmtPct, lowerBetter: false },
        { l: "CAGR Lucros 5a", f: "cagrLucros", fmt: fmtPct, lowerBetter: false },
      ],
    },
    leverage: {
      label: "Endividamento",
      cols: [
        { l: "Dív.Líq/EBITDA", f: "divLiqEbitda", fmt: fmtMult, lowerBetter: true },
        { l: "Dív.Líq/PL",     f: "divLiqPL",     fmt: fmtMult, lowerBetter: true },
        { l: "Liq. Corrente",  f: "liqCorr",      fmt: fmtMult, lowerBetter: false },
      ],
    },
  };

  // Compute medians for each visible column
  const currentView = VIEWS[view];
  const cols = currentView.cols.map(c => ({ ...c, med: median(c.f) }));

  return (
    <div>
      {/* Top bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          background: C.surface, border: `1px solid ${status === "ok" ? C.positive : status === "error" ? C.negative : C.border}`,
          borderRadius: 5, padding: "7px 14px",
        }}>
          {status === "loading"
            ? <div style={{ width: 8, height: 8, border: `1.5px solid ${C.accent}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
            : <div style={{ width: 8, height: 8, borderRadius: "50%", background: status === "ok" ? C.positive : status === "error" ? C.negative : C.muted }} />
          }
          <span style={{ fontSize: 11, color: C.sub, letterSpacing: "0.06em", textTransform: "uppercase" }}>
            {status === "loading" && `Buscando ${progress.done}/${progress.total} no Status Invest…`}
            {status === "ok" && `${Object.keys(data).length}/${tradeable.length} ativos · ${lastFetch}${progress.blocked > 0 ? ` · ${progress.blocked} bloqueados` : ""}${progress.failed > progress.blocked ? ` · ${progress.failed - progress.blocked} falhas` : ""}`}
            {status === "error" && (errMsg || "Erro")}
            {status === "idle" && "Status Invest"}
          </span>
        </div>

        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 5, overflow: "hidden" }}>
          {Object.entries(VIEWS).map(([id, v]) => (
            <button key={id} onClick={() => setView(id)} style={{
              background: view === id ? C.accent + "22" : "transparent",
              border: "none", borderRight: `1px solid ${C.border}`,
              color: view === id ? C.accent : C.sub,
              fontWeight: view === id ? 700 : 400,
              padding: "6px 14px", cursor: "pointer", fontSize: 11, fontFamily: "inherit",
              letterSpacing: "0.04em",
            }}>{v.label}</button>
          ))}
        </div>

        <button onClick={loadAll} disabled={status === "loading"} style={{
          background: status === "error" ? C.negative + "18" : "transparent",
          border: `1px solid ${status === "error" ? C.negative : C.muted}`,
          borderRadius: 5, color: status === "error" ? C.negative : status === "loading" ? C.muted : C.sub,
          padding: "6px 14px", cursor: status === "loading" ? "not-allowed" : "pointer", fontSize: 11,
          fontFamily: "inherit", letterSpacing: "0.04em",
        }}>↺ Atualizar</button>

        <span style={{ marginLeft: "auto", fontSize: 10, color: C.muted, fontStyle: "italic" }}>
          Verde/vermelho ≈ ±15% vs mediana da carteira
        </span>
      </div>

      {/* Table */}
      <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 780 }}>
          <thead>
            <tr style={{ background: C.surface2, borderBottom: `1px solid ${C.border}` }}>
              <th onClick={() => handleSort("ativo")} className="sth"
                style={{ padding: "10px 12px", textAlign: "left", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: C.sub, fontWeight: 600 }}>
                Ativo<Arr f="ativo"/>
              </th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: C.sub, fontWeight: 600 }}>
                Setor
              </th>
              <th onClick={() => handleSort("exp")} className="sth"
                style={{ padding: "10px 12px", textAlign: "right", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: C.sub, fontWeight: 600 }}>
                Exp<Arr f="exp"/>
              </th>
              <th onClick={() => handleSort("marketCap")} className="sth"
                style={{ padding: "10px 12px", textAlign: "right", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: C.sub, fontWeight: 600 }}>
                Mkt Cap<Arr f="marketCap"/>
              </th>
              {cols.map(col => (
                <th key={col.l} onClick={() => handleSort(col.f)} className="sth"
                  style={{ padding: "10px 12px", textAlign: "right", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: C.sub, fontWeight: 600 }}>
                  {col.l}<Arr f={col.f}/>
                </th>
              ))}
            </tr>
            <tr style={{ background: C.surface2, borderBottom: `1px solid ${C.border}` }}>
              <td colSpan={4} style={{ padding: "5px 12px", fontSize: 9, color: C.muted, letterSpacing: "0.1em", textTransform: "uppercase", fontStyle: "italic" }}>
                Mediana da carteira →
              </td>
              {cols.map(col => (
                <td key={col.l} style={{ padding: "5px 12px", textAlign: "right", fontSize: 10, fontFamily: "monospace", color: C.accent, fontWeight: 600 }}>
                  {col.med != null ? col.fmt(col.med) : "—"}
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((r, i) => {
              const col = SECTOR_COLOR[r.sec] || "#555";
              const bg  = i % 2 === 0 ? C.surface : "#161616";
              const hasData = Object.keys(data[r.ativo] || {}).length > 0;
              return (
                <tr key={r.ativo} className="pr" style={{ borderBottom: `1px solid ${C.border2}` }}>
                  <td style={{ padding: "8px 12px", background: bg }}>
                    <a href={`https://statusinvest.com.br/acoes/${r.ativo.toLowerCase()}`}
                       target="_blank" rel="noopener noreferrer"
                       style={{ fontWeight: 700, color: col, fontSize: 13, fontFamily: "monospace", textDecoration: "none" }}>
                      {r.ativo}
                    </a>
                    {!hasData && status === "ok" && (
                      <span style={{ marginLeft: 8, fontSize: 9, color: C.muted, fontStyle: "italic" }}>sem dados</span>
                    )}
                  </td>
                  <td style={{ padding: "8px 12px", background: bg }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 10, color: C.sub }}>
                      <span style={{ width: 5, height: 5, borderRadius: "50%", background: col, flexShrink: 0, display: "inline-block" }}/>
                      {r.sec}
                    </span>
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", color: C.sub, background: bg }}>
                    {(r.exp * 100).toFixed(2)}%
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "monospace", color: hasData ? C.text : C.muted, background: bg }}>
                    {fmtMcap(r.marketCap)}
                  </td>
                  {cols.map(c => {
                    const v = r[c.f];
                    const cellColor = c.lowerBetter == null
                      ? C.text
                      : colorVsMedian(v, c.med, c.lowerBetter);
                    return (
                      <td key={c.l} style={{
                        padding: "8px 12px", textAlign: "right", fontFamily: "monospace",
                        color: v == null ? C.muted : cellColor, background: bg,
                        fontWeight: v != null && cellColor !== C.text ? 600 : 400,
                      }}>
                        {c.fmt(v)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: 12, fontSize: 10, color: C.muted, fontStyle: "italic", lineHeight: 1.6 }}>
        Fonte: Status Invest (scraping HTML público) · Múltiplos trailing 12m · CAGR 5 anos quando disponível ·
        <span style={{ color: C.positive, fontWeight: 600 }}> Verde</span> = atrativo vs. mediana da carteira ·
        <span style={{ color: C.negative, fontWeight: 600 }}> Vermelho</span> = caro/desfavorável vs. mediana ·
        Clique no ticker para abrir a página completa no Status Invest. Em caso de bloqueio do Cloudflare, aguarde alguns minutos e atualize.
      </div>
    </div>
  );
}

// ── Main Dashboard ─────────────────────────────────────────────────────────────
export default function Dashboard() {
  const [data,setData]   = useState(DEFAULT_DATA);
  const [err,setErr]     = useState(null);
  const [drag,setDrag]   = useState(false);
  const [tab,setTab]     = useState("positions");
  const [sortF,setSortF] = useState("exp");
  const [sortD,setSortD] = useState(-1);

  // Index state
  const [ibov,setIbov]             = useState({});
  const [idiv,setIdiv]             = useState({});
  const [ibovStatus,setIbovStatus] = useState("idle");
  const [idivStatus,setIdivStatus] = useState("idle");
  const [ibovFetch,setIbovFetch]   = useState(null);
  const [idivFetch,setIdivFetch]   = useState(null);
  const [ibovAttempts,setIbovAttempts] = useState(0);
  const [idivAttempts,setIdivAttempts] = useState(0);

  const loadIndex = useCallback(async (which) => {
    const setStatus   = which==="IBOV" ? setIbovStatus   : setIdivStatus;
    const setIndexData= which==="IBOV" ? setIbov         : setIdiv;
    const setFetch    = which==="IBOV" ? setIbovFetch     : setIdivFetch;
    const setAttempts = which==="IBOV" ? setIbovAttempts  : setIdivAttempts;

    setStatus("loading");
    setAttempts(n => n + 1);

    // 12-second timeout so the user knows quickly if B3 is unreachable
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
      const result = await fetchFullIndex(which, controller.signal);
      clearTimeout(timeout);
      if (Object.keys(result).length === 0) throw new Error("empty");
      setIndexData(result);
      setStatus("ok");
      setFetch(new Date().toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}));
    } catch(e) {
      clearTimeout(timeout);
      console.error(`Failed to fetch ${which}:`, e.message || e);
      setStatus("error");
    }
  }, []);

  // Auto-fetch both indexes on mount
  useEffect(() => {
    loadIndex("IBOV");
    loadIndex("IDIV");
  }, [loadIndex]);

  const handlePortfolioFile = useCallback(file=>{
    setErr(null);
    if (!file.name.match(/\.(csv|txt)$/i)) { setErr("Use CSV."); return; }
    const rd=new FileReader();
    rd.onload=e=>{
      try {
        const p=parsePortfolioCSV(e.target.result);
        if (p.positions.length>0) {
          const m=file.name.match(/(\d{2})(\d{2})(\d{4})/);
          if (m) p.date=`${m[1]}/${m[2]}/${m[3]}`;
          setData(p);
        } else setErr("Nenhuma posição encontrada.");
      } catch { setErr("Erro ao processar."); }
    };
    rd.readAsText(file,"UTF-8");
  },[]);

  const onDrop=useCallback(e=>{
    e.preventDefault();setDrag(false);
    if (e.dataTransfer.files[0]) handlePortfolioFile(e.dataTransfer.files[0]);
  },[handlePortfolioFile]);

  const sorted=useMemo(()=>[...data.positions].sort((a,b)=>sortD*(a[sortF]-b[sortF])),[data.positions,sortF,sortD]);
  const top5=useMemo(()=>[...data.positions].sort((a,b)=>b.exp-a.exp).slice(0,5),[data.positions]);
  const top5Total=top5.reduce((s,p)=>s+p.exp,0);
  const totalExp=data.positions.reduce((s,p)=>s+p.exp,0);
  const sectorData=useMemo(()=>{
    const m={};
    for (const p of data.positions){const s=SECTOR_MAP[p.ativo]||"Outros";m[s]=(m[s]||0)+p.exp*100;}
    return Object.entries(m).map(([name,value])=>({name,value:+value.toFixed(2)})).sort((a,b)=>b.value-a.value);
  },[data.positions]);

  const doSort=f=>{if(sortF===f)setSortD(d=>-d);else{setSortF(f);setSortD(-1);}};
  const Arr=({f})=>sortF===f
    ?<span style={{color:C.accent,marginLeft:3,fontSize:8}}>{sortD===-1?"▼":"▲"}</span>
    :<span style={{color:C.muted,marginLeft:3,fontSize:8}}>▼</span>;

  const bmTabReady = ibovStatus==="ok" || idivStatus==="ok";
  const TABS=[["positions","Posições"],["sectors","Setores"],["chart","Exposição"],["benchmark","Over / Under"],["marketwatch","Market Watch"],["performance","Performance"],["news","Notícias"],["stockguide","Stock Guide"]];

  return (
    <div style={{minHeight:"100vh",background:C.bg,color:C.text,fontFamily:"'Inter','Helvetica Neue',sans-serif"}}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap');
        *{box-sizing:border-box;margin:0;padding:0;}
        ::-webkit-scrollbar{width:4px;height:4px;}
        ::-webkit-scrollbar-track{background:${C.bg};}
        ::-webkit-scrollbar-thumb{background:${C.muted};border-radius:2px;}
        .pr:hover td{background:#1f1f1f !important;}
        .sth{cursor:pointer;user-select:none;}
        .sth:hover{color:${C.accent} !important;}
        .tab{cursor:pointer;border:none;background:none;font-family:inherit;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;transition:color 0.15s;padding:12px 20px;}
        .tab:hover{color:${C.accent};}
        .uz{transition:border-color 0.15s,background 0.15s;cursor:pointer;}
        .uz:hover{border-color:${C.accent} !important;}
        input[type=file]{display:none;}
        @keyframes fadeUp{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
        .fade{animation:fadeUp 0.25s ease forwards;}
        @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
      `}</style>

      {/* ── HEADER ── */}
      <div style={{background:"#0a0a0a",borderBottom:`1px solid ${C.border}`,padding:"0 28px",display:"flex",alignItems:"center",justifyContent:"space-between",height:52}}>
        <div style={{display:"flex",alignItems:"center",gap:20}}>
          <div style={{width:3,height:24,background:C.accent,borderRadius:2,flexShrink:0}}/>
          <div>
            <div style={{fontSize:15,fontWeight:600,color:C.white,letterSpacing:"0.01em"}}>
              Plural Dividendos <span style={{color:C.accent}}>FIA</span>
            </div>
            <div style={{fontSize:10,color:C.sub,letterSpacing:"0.1em",textTransform:"uppercase",marginTop:1}}>
              Plural Gestão · Posição {data.date||"—"}
            </div>
          </div>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:16}}>
          {/* Index status pills */}
          <div style={{display:"flex",gap:8}}>
            {[["IBOV",ibovStatus,C.ibov],["IDIV",idivStatus,C.idiv]].map(([lbl,st,col])=>(
              <div key={lbl} style={{display:"flex",alignItems:"center",gap:5,fontSize:10,color:st==="ok"?col:st==="loading"?C.accent:C.muted}}>
                {st==="loading"
                  ? <span style={{display:"inline-block",animation:"spin 1s linear infinite",fontSize:11}}>⟳</span>
                  : <span style={{width:6,height:6,borderRadius:"50%",background:st==="ok"?col:C.muted,display:"inline-block"}}/>
                }
                {lbl}
              </div>
            ))}
          </div>
          <div style={{width:1,height:28,background:C.border}}/>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:11,color:C.sub,letterSpacing:"0.06em",textTransform:"uppercase"}}>Patrimônio Líquido</div>
            <div style={{fontSize:16,fontWeight:700,color:C.white,marginTop:1}}>{fmtM(data.meta.pl)}</div>
          </div>
          <div style={{width:1,height:28,background:C.border}}/>
          <div className="uz" onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)}
            onDrop={onDrop} onClick={()=>document.getElementById("fi").click()}
            style={{border:`1px solid ${drag?C.accent:C.border}`,borderRadius:5,padding:"7px 14px",fontSize:11,color:C.sub,letterSpacing:"0.06em",textTransform:"uppercase",background:drag?C.surface:"transparent"}}>
            <input id="fi" type="file" accept=".csv,.txt" onChange={e=>e.target.files[0]&&handlePortfolioFile(e.target.files[0])}/>
            ↑ Importar CSV
          </div>
          {err&&<span style={{fontSize:10,color:C.negative}}>{err}</span>}
        </div>
      </div>

      {/* ── KPI ROW ── */}
      <div style={{padding:"20px 28px",display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:12}}>
        <KPI label="Patrimônio Líquido" value={fmtM(data.meta.pl)} sub="BRL" color={C.accent}/>
        <KPI label="Caixa Financeiro" value={fmtM(data.meta.caixaDinheiro)} sub="Disponível em conta" color={C.positive}/>
        <KPI label="Exposição Caixa" value={pct(data.meta.expCaixa)} sub="Caixa + a receber / PL" note="≠ Caixa financeiro" color={C.positive}/>
        <KPI label="Exposição Comprada" value={pct(data.meta.expComprada)} sub={`${data.positions.length} ativos`} color={C.accent}/>
        <KPI label="Concentração Top 5" value={pct(top5Total)} sub={top5.map(p=>p.ativo).join(" · ")} color={C.negative}/>
      </div>

      {/* ── TOP 5 STRIP ── */}
      <div style={{marginLeft:28,marginRight:28,marginBottom:20,background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"12px 18px",display:"flex",alignItems:"center",gap:32,overflowX:"auto"}}>
        <span style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",flexShrink:0}}>5 Maiores</span>
        {top5.map((p,i)=>{
          const col=SECTOR_COLOR[SECTOR_MAP[p.ativo]||"Outros"];
          return (
            <div key={p.ativo} style={{display:"flex",alignItems:"center",gap:9,flexShrink:0}}>
              <span style={{fontSize:10,color:C.muted}}>#{i+1}</span>
              <span style={{fontSize:13,fontWeight:700,color:col}}>{p.ativo}</span>
              <div style={{width:52,height:2,background:C.muted,borderRadius:1}}>
                <div style={{width:`${(p.exp/top5[0].exp)*100}%`,height:"100%",background:col,borderRadius:1}}/>
              </div>
              <span style={{fontSize:12,fontWeight:600,color:C.text}}>{pct(p.exp)}</span>
            </div>
          );
        })}
        <div style={{marginLeft:"auto",flexShrink:0,fontSize:11,color:C.sub}}>
          Soma <span style={{color:C.negative,fontWeight:700}}>{pct(top5Total)}</span>
        </div>
      </div>

      {/* ── INDEX STATUS STRIP (shown on benchmark tab) ── */}
      {tab==="benchmark"&&(
        <div style={{marginLeft:28,marginRight:28,marginBottom:16,display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <IndexBadge label="IBOVESPA" color={C.ibov} status={ibovStatus}
            count={Object.keys(ibov).length} lastFetch={ibovFetch} attempts={ibovAttempts}
            onRetry={()=>loadIndex("IBOV")}/>
          <IndexBadge label="IDIV" color={C.idiv} status={idivStatus}
            count={Object.keys(idiv).length} lastFetch={idivFetch} attempts={idivAttempts}
            onRetry={()=>loadIndex("IDIV")}/>
        </div>
      )}

      {/* ── TABS ── */}
      <div style={{marginLeft:28,marginRight:28,borderBottom:`1px solid ${C.border}`,display:"flex",marginBottom:20}}>
        {TABS.map(([id,label])=>(
          <button key={id} className="tab" onClick={()=>setTab(id)} style={{
            color:tab===id?C.accent:C.sub,
            fontWeight:tab===id?600:400,
            borderBottom:tab===id?`2px solid ${C.accent}`:"2px solid transparent",
            position:"relative",
          }}>
            {label}
            {id==="benchmark"&&(ibovStatus==="loading"||idivStatus==="loading")&&(
              <span style={{position:"absolute",top:9,right:6,fontSize:9,color:C.accent,animation:"spin 1s linear infinite",display:"inline-block"}}>⟳</span>
            )}
            {id==="benchmark"&&bmTabReady&&tab!=="benchmark"&&(
              <span style={{position:"absolute",top:10,right:6,width:5,height:5,borderRadius:"50%",background:C.positive,display:"block"}}/>
            )}
          </button>
        ))}
      </div>

      {/* ── CONTENT ── */}
      <div style={{padding:"0 28px 40px"}} className="fade">

        {tab==="positions"&&(
          <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,overflow:"hidden"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead>
                <tr style={{background:C.surface2,borderBottom:`1px solid ${C.border}`}}>
                  {[{l:"#",f:null,a:"center",w:36},{l:"Ativo",f:null,a:"left"},{l:"Setor",f:null,a:"left"},
                    {l:"Qtd",f:"qtd",a:"right"},{l:"Exp %",f:"exp",a:"right"},{l:"Valor Est.",f:null,a:"right"},{l:"Peso",f:null,a:"left",w:130}]
                    .map(({l,f,a,w})=>(
                      <th key={l} className={f?"sth":""} onClick={f?()=>doSort(f):undefined}
                        style={{padding:"10px 14px",textAlign:a,fontSize:9,letterSpacing:"0.14em",textTransform:"uppercase",color:C.sub,fontWeight:600,width:w}}>
                        {l}{f&&<Arr f={f}/>}
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((p,i)=>{
                  const sec=SECTOR_MAP[p.ativo]||"Outros";
                  const col=SECTOR_COLOR[sec];
                  const bg=i%2===0?C.surface:"#161616";
                  return (
                    <tr key={p.ativo} className="pr" style={{borderBottom:`1px solid ${C.border2}`}}>
                      <td style={{padding:"9px 14px",textAlign:"center",color:C.muted,fontSize:10,background:bg}}>{i+1}</td>
                      <td style={{padding:"9px 14px",background:bg}}><span style={{fontWeight:700,color:col,fontSize:13}}>{p.ativo}</span></td>
                      <td style={{padding:"9px 14px",background:bg}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:10,color:C.sub}}>
                          <span style={{width:5,height:5,borderRadius:"50%",background:col,flexShrink:0,display:"inline-block"}}/>{sec}
                        </span>
                      </td>
                      <td style={{padding:"9px 14px",textAlign:"right",color:C.sub,fontFamily:"monospace",background:bg}}>{fmtN(p.qtd,0)}</td>
                      <td style={{padding:"9px 14px",textAlign:"right",fontWeight:700,color:C.text,fontFamily:"monospace",background:bg}}>{pct(p.exp)}</td>
                      <td style={{padding:"9px 14px",textAlign:"right",color:C.sub,fontFamily:"monospace",background:bg}}>{fmtM(p.exp*data.meta.pl)}</td>
                      <td style={{padding:"9px 14px",background:bg}}>
                        <div style={{width:"100%",height:3,background:C.muted,borderRadius:2}}>
                          <div style={{width:`${Math.min(100,(p.exp/(top5[0]?.exp||1))*100)}%`,height:"100%",background:col,borderRadius:2}}/>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{borderTop:`1px solid ${C.border}`,background:C.surface2}}>
                  <td colSpan={3} style={{padding:"9px 14px",fontSize:9,letterSpacing:"0.14em",textTransform:"uppercase",color:C.sub}}>Total · {data.positions.length} ativos</td>
                  <td/>
                  <td style={{padding:"9px 14px",textAlign:"right",fontWeight:700,color:C.accent,fontFamily:"monospace"}}>{pct(totalExp)}</td>
                  <td style={{padding:"9px 14px",textAlign:"right",color:C.sub,fontFamily:"monospace"}}>{fmtM(totalExp*data.meta.pl)}</td>
                  <td/>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {tab==="sectors"&&(
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16}}>
            <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"20px 22px"}}>
              <div style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",marginBottom:16}}>Distribuição Setorial</div>
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie data={sectorData} cx="50%" cy="50%" innerRadius={70} outerRadius={110} paddingAngle={2} dataKey="value">
                    {sectorData.map(e=><Cell key={e.name} fill={SECTOR_COLOR[e.name]||"#555"}/>)}
                  </Pie>
                  <Tooltip content={<PieTip/>}/>
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"20px 22px"}}>
              <div style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",marginBottom:18}}>Exposição por Setor</div>
              <div style={{display:"flex",flexDirection:"column",gap:11}}>
                {sectorData.map(s=>{
                  const col=SECTOR_COLOR[s.name]||"#555";
                  return (
                    <div key={s.name} style={{display:"flex",alignItems:"center",gap:12}}>
                      <div style={{width:7,height:7,borderRadius:"50%",background:col,flexShrink:0}}/>
                      <div style={{width:155,fontSize:12,color:C.text}}>{s.name}</div>
                      <div style={{flex:1,height:2,background:C.muted,borderRadius:2}}>
                        <div style={{width:`${(s.value/sectorData[0].value)*100}%`,height:"100%",background:col,borderRadius:2}}/>
                      </div>
                      <div style={{width:50,textAlign:"right",fontSize:12,fontWeight:700,color:C.text,fontFamily:"monospace"}}>{s.value.toFixed(2)}%</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {tab==="chart"&&(
          <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"20px 22px"}}>
            <div style={{fontSize:9,letterSpacing:"0.18em",color:C.sub,textTransform:"uppercase",marginBottom:20}}>Exposição por Ativo — % do PL</div>
            <ResponsiveContainer width="100%" height={370}>
              <BarChart data={[...data.positions].sort((a,b)=>b.exp-a.exp).map(p=>({name:p.ativo,exp:+(p.exp*100).toFixed(2)}))} margin={{top:4,right:12,left:0,bottom:54}}>
                <CartesianGrid strokeDasharray="2 5" stroke={C.border} vertical={false}/>
                <XAxis dataKey="name" tick={{fill:C.sub,fontSize:10,fontFamily:"monospace"}} angle={-45} textAnchor="end" interval={0}/>
                <YAxis tick={{fill:C.sub,fontSize:10,fontFamily:"monospace"}} tickFormatter={v=>v+"%"}/>
                <Tooltip content={<Tip/>}/>
                <Bar dataKey="exp" radius={[2,2,0,0]}>
                  {[...data.positions].sort((a,b)=>b.exp-a.exp).map(p=>(
                    <Cell key={p.ativo} fill={SECTOR_COLOR[SECTOR_MAP[p.ativo]||"Outros"]||"#555"}/>
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {tab==="benchmark"&&(
          <BenchmarkTab
            positions={data.positions}
            ibov={ibov} idiv={idiv}
            ibovStatus={ibovStatus} idivStatus={idivStatus}
          />
        )}

        {tab==="marketwatch"&&(
          <MarketWatchTab positions={data.positions}/>
        )}

        {tab==="performance"&&(
          <PerformanceTab positions={data.positions}/>
        )}

        {tab==="news"&&(
          <NewsTab positions={data.positions}/>
        )}

        {tab==="stockguide"&&(
          <StockGuideTab positions={data.positions}/>
        )}
      </div>

      {/* ── FOOTER ── */}
      <div style={{padding:"0 28px 24px"}}>
        <div style={{borderTop:`1px solid ${C.border}`,paddingTop:14,display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:40}}>
          <p style={{fontSize:9,color:C.muted,letterSpacing:"0.08em",textTransform:"uppercase"}}>
            Plural Gestão · Plural Dividendos FIA · Posição {data.date||"—"} · Uso interno restrito
          </p>
          <p style={{fontSize:10,color:C.muted,textAlign:"right",maxWidth:520,fontStyle:"italic",lineHeight:1.6,flexShrink:0}}>
            Caixa Financeiro (R$): disponível em conta na data-base, sem valores a receber.
            Exposição Caixa (%): inclui o caixa financeiro mais valores a receber ainda não liquidados.
          </p>
        </div>
      </div>
    </div>
  );
}
