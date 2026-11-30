/**
 * Mapa da rede óptica por cidade, para a tela de parede (/tv/cubatao).
 *
 * Lê o KML/KMZ exportado do mapa do NOC (Google Earth) em knowledge/mapas/ — o arquivo mais
 * novo, ou o indicado em MAPA_KML — e devolve só o que cai dentro da cidade pedida: cabos
 * (traçado simplificado para caber leve numa TV), caixas (CTO, CEO, reserva técnica) e o
 * projeto/bairro de cada um (a pasta do KML). O resultado fica em cache até o arquivo mudar.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { nocConfig } from './config.js';

export type TipoPonto = 'cto' | 'ceo' | 'reserva' | 'predio' | 'outro';
export interface PontoMapa { n: string; t: TipoPonto; p: [number, number]; pj: string }
export interface LinhaMapa { n: string; c: string; w: number; pj: string; p: [number, number][]; m: number }
export interface ProjetoMapa { nome: string; centro: [number, number]; cto: number; ceo: number; cabos_m: number }
export interface MapaCidade {
  cidade: string;
  arquivo: string;
  atualizadoEm: string;
  limites: { sul: number; norte: number; oeste: number; leste: number };
  /** Recorte mostrado na TV (o que fica fora, como o backbone até Posto Aldo, é cortado). */
  vista?: { sul: number; norte: number; oeste: number; leste: number };
  projetos: ProjetoMapa[];
  linhas: LinhaMapa[];
  pontos: PontoMapa[];
  resumo: { cto: number; ceo: number; reserva: number; outros: number; cabos: number; cabos_km: number };
}

/** Retângulo de cada cidade (sul, norte, oeste, leste). Cubatão: Casqueiro/Caraguatá até Vila Natal, Cota 200 e Posto Aldo. */
type Caixa = { sul: number; norte: number; oeste: number; leste: number };
export const CIDADES: Record<string, Caixa & { nome: string; vista?: Caixa }> = {
  // vista: de Cota 200 a Piratininga, de Vila Elizabeth a Ilha Caraguatá (núcleo da rede, sem Posto Aldo).
  cubatao: { nome: 'Cubatão', sul: -23.945, norte: -23.82, oeste: -46.49, leste: -46.355, vista: { sul: -23.9415, norte: -23.8685, oeste: -46.4825, leste: -46.372 } },
};

const dirMapas = () => path.join(nocConfig.knowledge.docsDir, 'mapas');

async function arquivoDoMapa(): Promise<string> {
  const fixo = process.env.MAPA_KML?.trim();
  if (fixo) return fixo;
  const dir = dirMapas();
  const nomes = (await readdir(dir)).filter((f) => /\.km[lz]$/i.test(f));
  if (!nomes.length) throw new Error(`nenhum .kml/.kmz em ${dir}`);
  const comData = await Promise.all(nomes.map(async (f) => ({ f, t: (await stat(path.join(dir, f))).mtimeMs })));
  return path.join(dir, comData.sort((a, b) => b.t - a.t)[0].f);
}

/** Extrai o doc.kml de um KMZ (zip) sem dependência externa. */
function kmlDoKmz(buf: Buffer): string {
  const fim = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (fim < 0) throw new Error('KMZ inválido');
  let p = buf.readUInt32LE(fim + 16);
  const total = buf.readUInt16LE(fim + 10);
  for (let i = 0; i < total; i++) {
    const metodo = buf.readUInt16LE(p + 10), tam = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const nome = buf.toString('utf8', p + 46, p + 46 + nl);
    const local = buf.readUInt32LE(p + 42);
    if (/\.kml$/i.test(nome)) {
      const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const dados = buf.subarray(ini, ini + tam);
      return (metodo === 8 ? inflateRawSync(dados) : dados).toString('utf8');
    }
    p += 46 + nl + el + cl;
  }
  throw new Error('KMZ sem .kml dentro');
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** Texto do KML: tira CDATA/HTML, entidades e conserta UTF-8 lido como Latin-1 ("BOLSÃ£O"). */
function texto(s = ''): string {
  let t = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m)
    .replace(/\s+/g, ' ').trim();
  if (/Ã[\u0080-¿]/.test(t)) {
    const ok = Buffer.from(t, 'latin1').toString('utf8');
    if (!ok.includes('�')) t = ok;
  }
  return t;
}

const tag = (xml: string, nome: string) => xml.match(new RegExp(`<${nome}\\b[^>]*>([\\s\\S]*?)</${nome}>`))?.[1];

/** KML guarda cor como aabbggrr. */
function corKml(c?: string): string | undefined {
  const h = c?.trim().match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return h ? `#${h[4]}${h[3]}${h[2]}`.toLowerCase() : undefined;
}

interface Estilo { linha?: string; largura?: number }
function lerEstilos(xml: string) {
  const estilos = new Map<string, Estilo>();
  for (const m of xml.matchAll(/<Style\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/Style>/g)) {
    const ls = tag(m[2], 'LineStyle');
    estilos.set(m[1], { linha: corKml(ls && tag(ls, 'color')), largura: Number(ls && tag(ls, 'width')) || undefined });
  }
  for (const m of xml.matchAll(/<StyleMap\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/StyleMap>/g)) {
    const normal = m[2].match(/<key>normal<\/key>\s*<styleUrl>#?([^<]+)<\/styleUrl>/)?.[1];
    const e = normal && estilos.get(normal.trim());
    if (e) estilos.set(m[1], e);
  }
  return estilos;
}

function coords(xml: string): [number, number][] {
  const out: [number, number][] = [];
  for (const bloco of xml.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/g)) {
    for (const tok of bloco[1].trim().split(/\s+/)) {
      const [lon, lat] = tok.split(',').map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lon)) out.push([lat, lon]);
    }
  }
  return out;
}

function tipoDoPonto(nome: string, desc: string): TipoPonto {
  const n = nome.toUpperCase(), d = desc.toUpperCase();
  if (/\bC\.?\s?E\.?\s?[OPU]\b|MINI\s*C\.?E\.?O|EMENDA/.test(n)) return 'ceo';
  if (/^(RT|RE|R\.T)\b|RESERVA|SOBRA/.test(n)) return 'reserva';
  if (/\bCTO\b/.test(n) || /^\d{1,5}[A-Z]?$/.test(n) || /^CTO\b/.test(d)) return 'cto';
  if (/PREDIO|PRÉDIO|BLOCO|TORRE/.test(n)) return 'predio';
  return 'outro';
}

const R = 6371000;
const rad = (g: number) => (g * Math.PI) / 180;
function metros(a: [number, number], b: [number, number]) {
  const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2)), y = rad(b[0] - a[0]);
  return Math.sqrt(x * x + y * y) * R;
}

/** Douglas-Peucker em metros (projeção local), arredondando para ~1 m. */
function simplificar(p: [number, number][], tol = 2.5): [number, number][] {
  if (p.length < 3) return p.map(arred);
  const kx = Math.cos(rad(p[0][0])) * 111320, ky = 110540;
  const xy = p.map(([la, lo]) => [lo * kx, la * ky]);
  const manter = new Uint8Array(p.length); manter[0] = manter[p.length - 1] = 1;
  const pilha: [number, number][] = [[0, p.length - 1]];
  while (pilha.length) {
    const [i, j] = pilha.pop()!;
    const [ax, ay] = xy[i], [bx, by] = xy[j];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
    let maior = 0, k = -1;
    for (let m = i + 1; m < j; m++) {
      const t = Math.max(0, Math.min(1, ((xy[m][0] - ax) * dx + (xy[m][1] - ay) * dy) / l2));
      const d = Math.hypot(xy[m][0] - ax - t * dx, xy[m][1] - ay - t * dy);
      if (d > maior) { maior = d; k = m; }
    }
    if (maior > tol && k > 0) { manter[k] = 1; pilha.push([i, k], [k, j]); }
  }
  return p.filter((_, i) => manter[i]).map(arred);
}
const arred = ([la, lo]: [number, number]): [number, number] => [Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5];

/** Percorre o KML guardando a pasta (projeto) de nível mais alto de cada Placemark. */
function lerPlacemarks(xml: string) {
  const re = /<(\/?)(Folder|Placemark)\b[^>]*>/g;
  const pastas: string[] = [];
  const itens: Array<{ xml: string; pastas: string[] }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[2] === 'Folder') {
      if (m[1]) pastas.pop();
      else pastas.push(texto(xml.slice(re.lastIndex, re.lastIndex + 600).match(/^\s*<name>([\s\S]*?)<\/name>/)?.[1] ?? ''));
    } else if (!m[1]) {
      const fim = xml.indexOf('</Placemark>', re.lastIndex);
      if (fim < 0) break;
      itens.push({ xml: xml.slice(re.lastIndex, fim), pastas: [...pastas] });
      re.lastIndex = fim + 12;
    }
  }
  return itens;
}

/** Nome do projeto: a primeira pasta abaixo da raiz "UPDOWN" (ex.: "PROJETO VILA NATAL" → "Vila Natal"). */
function nomeProjeto(pastas: string[]) {
  const i = pastas.findIndex((p) => /^UPDOWN$/i.test(p));
  const bruto = pastas[i + 1] ?? pastas[0] ?? '';
  const limpo = bruto.replace(/\.km[lz]$/i, '').replace(/^(PROJETO|PROJ\.)\s*/i, '').replace(/ELIZATBETH/i, 'ELIZABETH').trim();
  return limpo ? limpo.toLowerCase().replace(/(^|[\s.+/-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()).replace(/\b(De|Da|Do|E)\b/g, (s) => s.toLowerCase()) : 'Sem projeto';
}

let cache: { chave: string; mapas: Map<string, MapaCidade> } | null = null;

export async function mapaDaCidade(cidade: string): Promise<MapaCidade> {
  const lim = CIDADES[cidade];
  if (!lim) throw new Error(`cidade desconhecida: ${cidade} (disponíveis: ${Object.keys(CIDADES).join(', ')})`);
  const arquivo = await arquivoDoMapa();
  const st = await stat(arquivo);
  const chave = `${arquivo}|${st.mtimeMs}`;
  if (cache?.chave !== chave) cache = { chave, mapas: new Map() };
  const pronto = cache.mapas.get(cidade);
  if (pronto) return pronto;

  const buf = await readFile(arquivo);
  const xml = /\.kmz$/i.test(arquivo) ? kmlDoKmz(buf) : buf.toString('utf8');
  const estilos = lerEstilos(xml);
  const dentro = ([la, lo]: [number, number]) => la >= lim.sul && la <= lim.norte && lo >= lim.oeste && lo <= lim.leste;

  const linhas: LinhaMapa[] = [];
  const pontos: PontoMapa[] = [];
  for (const it of lerPlacemarks(xml)) {
    const nome = texto(tag(it.xml, 'name'));
    const desc = texto(tag(it.xml, 'description'));
    const pj = nomeProjeto(it.pastas);
    const ptXml = tag(it.xml, 'Point');
    if (ptXml) {
      const [p] = coords(ptXml);
      if (p && dentro(p)) pontos.push({ n: nome || desc.slice(0, 40), t: tipoDoPonto(nome, desc), p: arred(p), pj });
      continue;
    }
    for (const ls of it.xml.matchAll(/<LineString\b[^>]*>([\s\S]*?)<\/LineString>/g)) {
      const p = coords(ls[1]);
      if (p.length < 2 || !p.some(dentro)) continue;
      const inline = tag(it.xml, 'Style');
      const estilo: Estilo = inline
        ? { linha: corKml(tag(tag(inline, 'LineStyle') ?? '', 'color')), largura: Number(tag(tag(inline, 'LineStyle') ?? '', 'width')) || undefined }
        : estilos.get(tag(it.xml, 'styleUrl')?.trim().replace(/^#/, '') ?? '') ?? {};
      let m = 0;
      for (let i = 1; i < p.length; i++) m += metros(p[i - 1], p[i]);
      linhas.push({ n: nome, c: estilo.linha ?? '#22d3ee', w: Math.min(estilo.largura ?? 2, 6), pj, p: simplificar(p), m: Math.round(m) });
    }
  }

  const porProjeto = new Map<string, { la: number; lo: number; n: number; cto: number; ceo: number; m: number }>();
  const acc = (pj: string) => porProjeto.get(pj) ?? porProjeto.set(pj, { la: 0, lo: 0, n: 0, cto: 0, ceo: 0, m: 0 }).get(pj)!;
  for (const p of pontos) {
    const a = acc(p.pj); a.la += p.p[0]; a.lo += p.p[1]; a.n++;
    if (p.t === 'cto') a.cto++; if (p.t === 'ceo') a.ceo++;
  }
  for (const l of linhas) acc(l.pj).m += l.m;
  const projetos: ProjetoMapa[] = [...porProjeto.entries()]
    .filter(([, a]) => a.n >= 3)
    .map(([nome, a]) => ({ nome, centro: arred([a.la / a.n, a.lo / a.n]), cto: a.cto, ceo: a.ceo, cabos_m: Math.round(a.m) }))
    .sort((a, b) => b.cto - a.cto);

  const conta = (t: TipoPonto) => pontos.filter((p) => p.t === t).length;
  const mapa: MapaCidade = {
    cidade: lim.nome,
    arquivo: path.basename(arquivo),
    atualizadoEm: new Date(st.mtimeMs).toISOString(),
    limites: { sul: lim.sul, norte: lim.norte, oeste: lim.oeste, leste: lim.leste },
    ...(lim.vista ? { vista: lim.vista } : {}),
    projetos,
    linhas,
    pontos,
    resumo: {
      cto: conta('cto'), ceo: conta('ceo'), reserva: conta('reserva'), outros: conta('outro') + conta('predio'),
      cabos: linhas.length, cabos_km: Math.round(linhas.reduce((s, l) => s + l.m, 0) / 100) / 10,
    },
  };
  cache.mapas.set(cidade, mapa);
  return mapa;
}

export const dirDosMapas = dirMapas;

/**
 * Alarmes ativos do Zabbix (severidade média ou mais) que citam a cidade ou um dos seus
 * projetos/bairros no host ou no problema. Sem Zabbix configurado, volta vazio.
 */
export async function alarmesDaCidade(cidade: string) {
  const { connectorEnabled } = await import('./config.js');
  if (!connectorEnabled('zabbix')) return { configurado: false, total: 0, alarmes: [] as Array<Record<string, unknown>> };
  const { activeProblems } = await import('./connectors/zabbix.js');
  const mapa = await mapaDaCidade(cidade);
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const termos = [...new Set([
    norm(mapa.cidade), 'CASQUEIRO', 'VILA NATAL', 'VNATAL', 'C300', 'C350',
    ...mapa.projetos.map((p) => norm(p.nome)).filter((t) => t.length >= 5 && !/ROTAS|SEM PROJETO/.test(t)),
  ])];
  const r = await activeProblems({ minSeverity: 3, limit: 300 });
  const alarmes = r.problems.filter((p) => {
    const txt = ` ${norm(`${p.host} ${p.problema}`)} `;
    return termos.some((t) => txt.includes(` ${t} `) || txt.includes(t.replace(/ /g, '')));
  });
  return { configurado: true, total: alarmes.length, alarmes: alarmes.slice(0, 40), ...(r.erros ? { erros: r.erros } : {}) };
}
