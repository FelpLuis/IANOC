/**
 * Mapa da rede de uma cidade inteira numa TV (abra /tv/cubatao numa TV de 43", tela cheia).
 *
 * Desenha, a partir do KML do mapa do NOC (knowledge/mapas/), todos os cabos e caixas da
 * cidade numa só tela: cabos coloridos por projeto/bairro, backbone em destaque, CTOs,
 * CEOs e reservas técnicas, e o nome de cada bairro. Ao lado, os números da rede, os bairros
 * por quantidade de CTO e os alarmes ativos do Zabbix que citam a cidade ou um bairro (o
 * bairro em alarme pisca no mapa). Tudo em unidades da altura da tela: o mesmo layout
 * serve para 1080p e 4K. Os alarmes atualizam a cada minuto; o mapa, a cada 15 min.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Cable, Maximize, Minimize, RadioTower } from 'lucide-react';

type P = [number, number];
interface Linha { n: string; c: string; w: number; pj: string; p: P[]; m: number }
interface Ponto { n: string; t: 'cto' | 'ceo' | 'reserva' | 'predio' | 'outro'; p: P; pj: string }
interface Projeto { nome: string; centro: P; cto: number; ceo: number; cabos_m: number }
interface Mapa {
  cidade: string; arquivo: string; atualizadoEm: string;
  projetos: Projeto[]; linhas: Linha[]; pontos: Ponto[];
  resumo: { cto: number; ceo: number; reserva: number; outros: number; cabos: number; cabos_km: number };
}
interface Alarme { host: string; problema: string; severidade: string; desde: string; reconhecido?: boolean }
interface Alarmes { configurado: boolean; total: number; alarmes: Alarme[] }

const BACKBONE = /^(rotas cabo|sem projeto)/i;
const W = 1000; // largura lógica do desenho (o SVG escala para a tela)

/** Cor estável por bairro, girando o matiz pelo ângulo de ouro (vizinhos ficam diferentes). */
function corDoProjeto(projetos: Projeto[]) {
  const m = new Map<string, string>();
  projetos.filter((p) => !BACKBONE.test(p.nome)).forEach((p, i) => m.set(p.nome, `hsl(${Math.round((i * 137.508) % 360)} 85% 62%)`));
  return (nome: string) => (BACKBONE.test(nome) ? '#fbbf24' : m.get(nome) ?? '#22d3ee');
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

function Relogio() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setAgora(new Date()), 1000); return () => window.clearInterval(t); }, []);
  return (
    <div className="text-right leading-none">
      <div className="font-display font-bold tabular-nums text-white" style={{ fontSize: '4.2vh' }}>{agora.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div>
      <div className="mt-[0.6vh] whitespace-nowrap font-mono uppercase tracking-[0.15em] text-cyan-300/70" style={{ fontSize: '1.3vh' }}>
        {agora.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: 'short' })}
      </div>
    </div>
  );
}

function Kpi({ valor, rotulo, cor }: { valor: string; rotulo: string; cor: string }) {
  return (
    <div className="rounded-[1vh] border border-white/10 bg-white/[0.03] px-[1.4vh] py-[1.1vh]">
      <div className="font-display font-bold tabular-nums" style={{ fontSize: '3.4vh', color: cor }}>{valor}</div>
      <div className="font-mono uppercase tracking-widest text-slate-400" style={{ fontSize: '1.15vh' }}>{rotulo}</div>
    </div>
  );
}

export function MapaCidadeTv({ cidade }: { cidade: string }) {
  const [mapa, setMapa] = useState<Mapa | null>(null);
  const [erro, setErro] = useState('');
  const [alarmes, setAlarmes] = useState<Alarmes | null>(null);
  const [cheia, setCheia] = useState(false);

  useEffect(() => {
    const carregar = () => fetch(`/api/noc/mapa/${encodeURIComponent(cidade)}`, { credentials: 'include' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setMapa(j); setErro(''); })
      .catch((e) => setErro(e instanceof Error ? e.message : String(e)));
    carregar();
    const t = window.setInterval(carregar, 15 * 60_000);
    return () => window.clearInterval(t);
  }, [cidade]);

  useEffect(() => {
    const carregar = () => fetch(`/api/noc/mapa/${encodeURIComponent(cidade)}/alarmes`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null)).then((j) => j && setAlarmes(j)).catch(() => {});
    carregar();
    const t = window.setInterval(carregar, 60_000);
    return () => window.clearInterval(t);
  }, [cidade]);

  useEffect(() => {
    const f = () => setCheia(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);

  // Projeção: equiretangular corrigida pela latitude, ajustada ao que existe no mapa.
  const geo = useMemo(() => {
    if (!mapa) return null;
    const todos: P[] = [...mapa.pontos.map((p) => p.p), ...mapa.linhas.flatMap((l) => l.p)];
    let sul = 90, norte = -90, oeste = 180, leste = -180;
    for (const [la, lo] of todos) { sul = Math.min(sul, la); norte = Math.max(norte, la); oeste = Math.min(oeste, lo); leste = Math.max(leste, lo); }
    const k = Math.cos(((sul + norte) / 2) * Math.PI / 180);
    const larg = (leste - oeste) * k, alt = norte - sul;
    const esc = W / larg;
    const H = alt * esc;
    const xy = ([la, lo]: P) => [((lo - oeste) * k) * esc, (norte - la) * esc] as const;
    const caminho = (p: P[]) => p.map((q, i) => { const [x, y] = xy(q); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join('');
    const metrosPorUnidade = (alt * 110540) / H;
    // Vista principal: onde estão 98% das CTOs (as pontas longas do backbone ficam no mapa de localização).
    const ctos = mapa.pontos.filter((p) => p.t === 'cto').map((p) => xy(p.p));
    const pct = (v: number[], q: number) => { const o = [...v].sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.max(0, Math.floor(q * (o.length - 1))))]; };
    const xs = ctos.map((c) => c[0]), ys = ctos.map((c) => c[1]);
    const m = 30;
    let vx0 = Math.max(0, pct(xs, 0.01) - m), vx1 = Math.min(W, pct(xs, 0.99) + m);
    let vy0 = Math.max(0, pct(ys, 0.01) - m), vy1 = Math.min(H, pct(ys, 0.99) + m);
    if (!ctos.length) { vx0 = 0; vx1 = W; vy0 = 0; vy1 = H; }
    return { H, xy, caminho, metrosPorUnidade, vista: { x: vx0, y: vy0, w: vx1 - vx0, h: vy1 - vy0 } };
  }, [mapa]);

  const cor = useMemo(() => corDoProjeto(mapa?.projetos ?? []), [mapa]);

  // Bairros citados nos alarmes ativos.
  const emAlarme = useMemo(() => {
    const s = new Set<string>();
    if (!mapa || !alarmes?.alarmes.length) return s;
    const txt = alarmes.alarmes.map((a) => ` ${norm(`${a.host} ${a.problema}`)} `).join(' ');
    for (const p of mapa.projetos) { const t = norm(p.nome); if (t.length >= 5 && (txt.includes(` ${t} `) || txt.includes(t.replace(/ /g, '')))) s.add(p.nome); }
    return s;
  }, [mapa, alarmes]);

  if (erro) return <div className="flex h-screen items-center justify-center bg-[#030712] p-10 text-center font-mono text-red-300">Mapa de {cidade} indisponível: {erro}</div>;
  if (!mapa || !geo) return <div className="flex h-screen items-center justify-center bg-[#030712] font-mono uppercase tracking-[0.3em] text-cyan-300/70">carregando o mapa de {cidade}…</div>;

  const { H, xy, caminho, vista } = geo;
  const r = vista.w / 1000; // unidade de desenho ≈ 1/1000 da largura visível
  const bairros = mapa.projetos.filter((p) => !BACKBONE.test(p.nome));
  const ordenadas = [...mapa.linhas].sort((a, b) => Number(BACKBONE.test(a.pj)) - Number(BACKBONE.test(b.pj)));
  const escalaKm = 1000 / geo.metrosPorUnidade; // 1 km em unidades do desenho
  const graves = (alarmes?.alarmes ?? []).filter((a) => /alta|desastre/i.test(a.severidade));

  // Nomes dos bairros sem sobreposição: os maiores primeiro; o que não cabe tenta acima/abaixo/lados ou fica só na lista.
  const rotulos: Array<{ p: Projeto; x: number; y: number; fs: number }> = [];
  const ocupados: Array<[number, number, number, number]> = [];
  for (const p of bairros) {
    const [cx, cy] = xy(p.centro);
    const fs = (p.cto >= 100 ? 17 : p.cto >= 40 ? 14 : 12) * r;
    const w = p.nome.length * fs * 0.62 + 4 * r, h = fs * 1.75;
    const tentativas = [[0, 0], [0, -h], [0, h], [w * 0.6, 0], [-w * 0.6, 0], [0, -2 * h], [0, 2 * h]];
    for (const [dx, dy] of tentativas) {
      const x = cx + dx, y = cy + dy;
      const caixa: [number, number, number, number] = [x - w / 2, y - fs, x + w / 2, y - fs + h];
      if (!ocupados.some((o) => caixa[0] < o[2] && caixa[2] > o[0] && caixa[1] < o[3] && caixa[3] > o[1])) {
        ocupados.push(caixa); rotulos.push({ p, x, y, fs }); break;
      }
    }
  }

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#030712] text-slate-200">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_30%_40%,rgba(34,211,238,0.07),transparent_60%)]" />

      {/* Mapa */}
      <div className="relative h-full flex-1 p-[1.6vh]">
        <svg viewBox={`${vista.x} ${vista.y} ${vista.w} ${vista.h}`} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
          <defs>
            <filter id="brilho" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={2.2 * r} result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {/* grade de 1 km */}
          <g stroke="rgba(148,163,184,0.06)" strokeWidth={0.6 * r}>
            {Array.from({ length: Math.ceil(W / escalaKm) + 1 }, (_, i) => <line key={`v${i}`} x1={i * escalaKm} y1={0} x2={i * escalaKm} y2={H} />)}
            {Array.from({ length: Math.ceil(H / escalaKm) + 1 }, (_, i) => <line key={`h${i}`} x1={0} y1={i * escalaKm} x2={W} y2={i * escalaKm} />)}
          </g>

          {/* cabos */}
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            {ordenadas.map((l, i) => {
              const bb = BACKBONE.test(l.pj);
              return <path key={i} d={caminho(l.p)} stroke={cor(l.pj)} strokeWidth={(bb ? 2.4 : 1.25) * r} strokeOpacity={bb ? 0.95 : 0.75} filter={bb ? 'url(#brilho)' : undefined} />;
            })}
          </g>

          {/* caixas */}
          <g>
            {mapa.pontos.filter((p) => p.t === 'cto').map((p, i) => { const [x, y] = xy(p.p); return <circle key={`c${i}`} cx={x} cy={y} r={1.5 * r} fill={cor(p.pj)} fillOpacity={0.95} />; })}
            {mapa.pontos.filter((p) => p.t === 'reserva').map((p, i) => { const [x, y] = xy(p.p); return <circle key={`r${i}`} cx={x} cy={y} r={2.2 * r} fill="none" stroke="#e2e8f0" strokeWidth={0.7 * r} />; })}
            {mapa.pontos.filter((p) => p.t === 'ceo').map((p, i) => { const [x, y] = xy(p.p); const s = 2.6 * r; return <rect key={`e${i}`} x={x - s / 2} y={y - s / 2} width={s} height={s} transform={`rotate(45 ${x} ${y})`} fill="#fde047" stroke="#030712" strokeWidth={0.5 * r} />; })}
          </g>

          {/* nomes dos bairros */}
          <g fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight={700} textAnchor="middle">
            {rotulos.map(({ p, x, y, fs }) => {
              const alarme = emAlarme.has(p.nome);
              return (
                <g key={p.nome}>
                  {alarme && <circle cx={xy(p.centro)[0]} cy={xy(p.centro)[1]} r={22 * r} fill="none" stroke="#ef4444" strokeWidth={2 * r}><animate attributeName="r" values={`${14 * r};${34 * r};${14 * r}`} dur="2s" repeatCount="indefinite" /><animate attributeName="opacity" values="1;0.1;1" dur="2s" repeatCount="indefinite" /></circle>}
                  <text x={x} y={y} fontSize={fs} fill={alarme ? '#fca5a5' : '#f8fafc'} stroke="#030712" strokeWidth={3 * r} paintOrder="stroke" style={{ letterSpacing: 0.4 * r }}>{p.nome.toUpperCase()}</text>
                  <text x={x} y={y + fs * 0.95} fontSize={fs * 0.7} fill={cor(p.nome)} stroke="#030712" strokeWidth={2.2 * r} paintOrder="stroke" fontWeight={600}>{p.cto} CTO</text>
                </g>
              );
            })}
          </g>

          {/* escala e norte */}
          <g transform={`translate(${vista.x + 14 * r} ${vista.y + vista.h - 12 * r})`} fontFamily="ui-monospace, monospace" fontSize={11 * r} fill="#94a3b8">
            <line x1={0} y1={0} x2={escalaKm} y2={0} stroke="#94a3b8" strokeWidth={1.2 * r} />
            <line x1={0} y1={-3 * r} x2={0} y2={3 * r} stroke="#94a3b8" strokeWidth={1.2 * r} />
            <line x1={escalaKm} y1={-3 * r} x2={escalaKm} y2={3 * r} stroke="#94a3b8" strokeWidth={1.2 * r} />
            <text x={escalaKm / 2} y={-5 * r} textAnchor="middle">1 km</text>
          </g>
          <g transform={`translate(${vista.x + vista.w - 16 * r} ${vista.y + 20 * r})`} fontFamily="ui-sans-serif" fontSize={10 * r} fill="#94a3b8" textAnchor="middle">
            <path d={`M0 ${-10 * r} L${5 * r} ${6 * r} L0 ${2 * r} L${-5 * r} ${6 * r}Z`} fill="#94a3b8" />
            <text y={17 * r}>N</text>
          </g>
        </svg>

        {/* localização: a rede inteira, com o recorte da vista principal */}
        <div className="absolute left-[2vh] top-[2vh] rounded-[1vh] border border-white/10 bg-slate-950/85 p-[0.8vh]" style={{ width: '24vh' }}>
          <svg viewBox={`${-10} ${-10} ${W + 20} ${H + 20}`} className="block w-full">
            <g fill="none" strokeLinecap="round">
              {ordenadas.map((l, i) => <path key={i} d={caminho(l.p)} stroke={cor(l.pj)} strokeWidth={BACKBONE.test(l.pj) ? 5 : 3} strokeOpacity={0.8} />)}
            </g>
            <rect x={vista.x} y={vista.y} width={vista.w} height={vista.h} fill="rgba(34,211,238,0.06)" stroke="#22d3ee" strokeWidth={4} strokeDasharray="14 8" />
          </svg>
          <div className="mt-[0.4vh] text-center font-mono uppercase tracking-widest text-slate-500" style={{ fontSize: '1vh' }}>rede inteira</div>
        </div>
      </div>

      {/* Painel lateral */}
      <aside className="relative flex h-full w-[28%] min-w-0 flex-col gap-[1.6vh] border-l border-white/10 bg-slate-950/60 p-[2.2vh]">
        <header className="flex items-start justify-between gap-[1vh]">
          <div className="min-w-0">
            <div className="flex items-center gap-[0.8vh] whitespace-nowrap font-mono uppercase tracking-[0.2em] text-cyan-300/80" style={{ fontSize: '1.3vh' }}><RadioTower style={{ width: '1.6vh', height: '1.6vh' }} /> Rede FTTH UpDown</div>
            <h1 className="font-sans font-extrabold leading-none tracking-tight text-white" style={{ fontSize: '5.2vh' }}>{mapa.cidade}</h1>
          </div>
          <Relogio />
        </header>

        <div className="grid grid-cols-3 gap-[1vh]">
          <Kpi valor={mapa.resumo.cto.toLocaleString('pt-BR')} rotulo="CTOs" cor="#22d3ee" />
          <Kpi valor={mapa.resumo.ceo.toLocaleString('pt-BR')} rotulo="CEOs" cor="#fde047" />
          <Kpi valor={`${mapa.resumo.cabos_km.toLocaleString('pt-BR')}`} rotulo="km de cabo" cor="#a78bfa" />
        </div>

        {/* alarmes */}
        <section className={`rounded-[1vh] border p-[1.4vh] ${graves.length ? 'border-red-500/50 bg-red-500/10' : 'border-emerald-500/30 bg-emerald-500/[0.06]'}`}>
          <div className="flex items-center justify-between font-mono uppercase tracking-widest" style={{ fontSize: '1.3vh' }}>
            <span className="flex items-center gap-[0.7vh]"><AlertTriangle style={{ width: '1.6vh', height: '1.6vh' }} className={graves.length ? 'text-red-400' : 'text-emerald-400'} /> Alarmes ativos</span>
            <span className={`font-display font-bold ${alarmes?.total ? 'text-red-300' : 'text-emerald-300'}`} style={{ fontSize: '2.6vh' }}>{alarmes ? alarmes.total : '—'}</span>
          </div>
          {!alarmes?.configurado && alarmes && <div className="mt-[0.6vh] text-slate-400" style={{ fontSize: '1.4vh' }}>Zabbix não configurado neste servidor.</div>}
          {alarmes?.configurado && !alarmes.total && <div className="mt-[0.6vh] text-emerald-200/80" style={{ fontSize: '1.5vh' }}>Nenhum alarme médio ou acima citando {mapa.cidade} ou seus bairros.</div>}
          <ul className="mt-[0.8vh] space-y-[0.6vh]">
            {(alarmes?.alarmes ?? []).slice(0, 5).map((a, i) => (
              <li key={i} className="truncate" style={{ fontSize: '1.45vh' }}>
                <b className={/alta|desastre/i.test(a.severidade) ? 'text-red-300' : 'text-amber-300'}>{a.host}</b> <span className="text-slate-300">{a.problema}</span> <span className="font-mono text-slate-500">{a.desde.slice(-5)}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* bairros */}
        <section className="min-h-0 flex-1 overflow-hidden">
          <div className="mb-[0.8vh] flex items-center justify-between font-mono uppercase tracking-widest text-slate-400" style={{ fontSize: '1.2vh' }}>
            <span>Bairros / projetos</span><span>CTO · CEO · cabo</span>
          </div>
          <ul className="columns-2 gap-[1.6vh]">
            {bairros.map((p) => (
              <li key={p.nome} className="flex break-inside-avoid items-center gap-[0.7vh] py-[0.28vh]" style={{ fontSize: '1.45vh' }}>
                <span className="inline-block shrink-0 rounded-full" style={{ width: '1vh', height: '1vh', background: cor(p.nome), boxShadow: emAlarme.has(p.nome) ? '0 0 0 0.35vh rgba(239,68,68,.7)' : undefined }} />
                <span className={`min-w-0 flex-1 truncate ${emAlarme.has(p.nome) ? 'font-bold text-red-300' : 'text-slate-200'}`}>{p.nome}</span>
                <span className="shrink-0 font-mono tabular-nums text-slate-400">{p.cto}·{p.ceo}·{(p.cabos_m / 1000).toFixed(1)}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* legenda */}
        <footer className="space-y-[0.8vh] border-t border-white/10 pt-[1.2vh] text-slate-400" style={{ fontSize: '1.3vh' }}>
          <div className="flex flex-wrap items-center gap-x-[1.8vh] gap-y-[0.6vh]">
            <span className="flex items-center gap-[0.6vh]"><span className="inline-block rounded-full bg-cyan-300" style={{ width: '0.9vh', height: '0.9vh' }} /> CTO</span>
            <span className="flex items-center gap-[0.6vh]"><span className="inline-block rotate-45 bg-yellow-300" style={{ width: '0.9vh', height: '0.9vh' }} /> CEO</span>
            <span className="flex items-center gap-[0.6vh]"><span className="inline-block rounded-full border border-slate-200" style={{ width: '1vh', height: '1vh' }} /> Reserva técnica</span>
            <span className="flex items-center gap-[0.6vh]"><Cable style={{ width: '1.5vh', height: '1.5vh' }} className="text-amber-400" /> Backbone</span>
            <span>Cabos na cor do bairro</span>
          </div>
          <div className="font-mono text-slate-500" style={{ fontSize: '1.1vh' }}>
            {mapa.arquivo} · {mapa.resumo.cabos} cabos · {mapa.resumo.reserva} reservas
          </div>
        </footer>
      </aside>

      {/* controles discretos (some na TV sem mouse) */}
      <div className="group absolute left-0 top-0 z-10 flex gap-2 p-3 opacity-0 transition-opacity hover:opacity-100">
        <a href="/" className="rounded-lg border border-white/15 bg-slate-900/80 p-2 text-slate-200" title="Voltar"><ArrowLeft className="h-5 w-5" /></a>
        <button
          type="button"
          className="rounded-lg border border-white/15 bg-slate-900/80 p-2 text-slate-200"
          title="Tela cheia"
          onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
        >
          {cheia ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}

export default MapaCidadeTv;
