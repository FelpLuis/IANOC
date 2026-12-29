/**
 * NIA no Echo Dot ("Alexa, abre meu jarvis"): endpoint HTTPS de uma skill privada da Alexa.
 *
 * A Alexa transcreve a pergunta e manda para POST /api/alexa; o Claude responde com as mesmas
 * ferramentas de leitura do chat, e a Alexa fala. Não há login nem filtro de IP nesta rota: quem
 * a protege é a assinatura da Amazon em cada pedido e o ID da skill (ALEXA_SKILL_ID).
 *
 * A Alexa espera só ~8 s. Consulta mais longa continua rodando aqui, e a resposta sai na
 * próxima fala da pessoa ("continua") ou quando ela abrir a skill de novo.
 */

import { verify, X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import type { Request, Response } from 'express';
import { askAssistant, askClaude, claudeConfigured, type AssistantEvent } from './assistant.js';
import { paragrafoFalado, simplificarFala } from './falado.js';
import { anotacoesSobre, pessoal, USUARIO_ECHO } from './pessoal.js';
import { rodadaDeVoz } from './tv.js';

// ---------------------------------------------------------------- assinatura da Amazon

const TOLERANCIA_MS = 150_000;

/** Só o endereço oficial dos certificados; new URL() já resolve "..", porta padrão e maiúsculas do host. */
export function urlCertificadoOk(endereco: string): boolean {
  try {
    const u = new URL(endereco);
    return u.protocol === 'https:' && u.hostname === 's3.amazonaws.com' && u.port === '' && u.pathname.startsWith('/echo.api/');
  } catch { return false; }
}

/** Certificado da Alexa, dentro da validade e encadeado até uma raiz confiável; null se não for. */
export function certificadoConfiavel(pem: string, raizes: readonly string[] = rootCertificates): X509Certificate | null {
  const cadeia = (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((c) => new X509Certificate(c));
  if (!cadeia[0]?.checkHost('echo-api.amazon.com', { subject: 'never' })) return null;
  const confiaveis = raizes.map((r) => new X509Certificate(r));
  const emitido = (c: X509Certificate, por: X509Certificate) => c.checkIssued(por) && c.verify(por.publicKey);
  const agora = Date.now();
  for (const [i, c] of cadeia.entries()) {
    if (agora < Date.parse(c.validFrom) || agora > Date.parse(c.validTo) || (i > 0 && !c.ca)) return null;
    if (confiaveis.some((r) => emitido(c, r))) return cadeia[0];
    if (!cadeia[i + 1] || !emitido(c, cadeia[i + 1])) return null;
  }
  return null;
}

export const assinaturaOk = (cert: X509Certificate, corpo: Buffer, assinatura: string) =>
  verify('RSA-SHA256', corpo, cert.publicKey, Buffer.from(assinatura, 'base64'));

const pems = new Map<string, string>();

async function pedidoDaAmazon(req: Request, corpo: Buffer): Promise<boolean> {
  const url = String(req.headers.signaturecertchainurl ?? '');
  const assinatura = String(req.headers['signature-256'] ?? '');
  if (!assinatura || !urlCertificadoOk(url)) return false;
  let pem = pems.get(url);
  if (!pem) {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!r.ok) return false;
    pem = await r.text();
  }
  const cert = certificadoConfiavel(pem);
  if (!cert) return false;
  pems.clear(); // só o certificado em uso
  pems.set(url, pem);
  return assinaturaOk(cert, corpo, assinatura);
}

// ---------------------------------------------------------------- conversa

interface PedidoAlexa {
  session?: { user?: { userId?: string } };
  context?: { System?: { application?: { applicationId?: string }; user?: { userId?: string } } };
  request?: { type?: string; timestamp?: string; intent?: { name?: string; slots?: Record<string, { value?: string }> } };
}

/**
 * A Alexa entrega só o que vem depois do começo da frase ("qual {pergunta}"), então cada começo
 * é um intent e volta aqui para a pergunta. Os nomes são os de docs/alexa/modelo-pt-BR.json.
 */
export const INICIO: Record<string, string> = {
  PerguntaIntent: '', QualIntent: 'qual', QuaisIntent: 'quais', QuantosIntent: 'quantos', QuantasIntent: 'quantas',
  QuemIntent: 'quem', ComoIntent: 'como', OndeIntent: 'onde', QuandoIntent: 'quando', PorQueIntent: 'por que',
  OQueIntent: 'o que', TemIntent: 'tem', ExisteIntent: 'existe', EstaIntent: 'está', LembreIntent: 'lembre que', EsquecaIntent: 'esqueça',
};

function falar(texto: string, encerrar = false) {
  const fala = (text: string) => ({ outputSpeech: { type: 'PlainText', text } });
  return {
    version: '1.0',
    response: {
      ...fala(texto.slice(0, 4000)), // a Alexa recusa fala acima de 8000 caracteres
      shouldEndSession: encerrar,
      ...(encerrar ? {} : {
        reprompt: fala('Mais alguma coisa, Chefe?'),
        // Pede a próxima fala como pergunta livre, sem precisar começar com uma palavra-chave.
        directives: [{
          type: 'Dialog.ElicitSlot', slotToElicit: 'pergunta',
          updatedIntent: { name: 'PerguntaIntent', confirmationStatus: 'NONE', slots: { pergunta: { name: 'pergunta', confirmationStatus: 'NONE' } } },
        }],
      }),
    },
  };
}

// Uma consulta por vez em cada conta da Alexa; a resposta espera aqui até ser falada.
const pendentes = new Map<string, Promise<string>>();
const VALIDADE_MS = 10 * 60_000;

/** Responde um pedido já autenticado, dentro de `prazoMs`. */
export async function conversar(p: PedidoAlexa, perguntar: (usuario: string, pergunta: string) => Promise<string>, prazoMs: number) {
  const { type, intent } = p.request ?? {};
  if (type === 'SessionEndedRequest') return { version: '1.0', response: {} };
  const usuario = p.context?.System?.user?.userId ?? p.session?.user?.userId ?? '';
  const nome = intent?.name ?? '';
  const slot = (intent?.slots?.pergunta?.value ?? '').trim();
  // Na pergunta livre, "parar" pode chegar como texto em vez de AMAZON.StopIntent.
  if (/^AMAZON\.(Stop|Cancel|NavigateHome)Intent$/.test(nome) || (nome === 'PerguntaIntent' && /^(parar?|pare|sair|tchau|cancelar?|encerrar?|obrigad[oa])$/i.test(slot))) {
    return falar('Até mais, Chefe.', true);
  }

  let pendente = pendentes.get(usuario);
  if (!pendente) {
    if (type === 'LaunchRequest') return falar('NIA na escuta, Chefe. O que você precisa?');
    if (!(nome in INICIO) || !slot) return falar('Pergunte sobre a rede. Por exemplo, quais alarmes estão ativos agora. Para sair, diga parar.');
    pendente = perguntar(usuario, `${INICIO[nome]} ${slot}`.trim()).catch((e) => {
      console.error('[alexa] falha:', e);
      return 'Não consegui consultar agora, Chefe. Tente de novo daqui a pouco.';
    });
    const minha = pendente;
    pendentes.set(usuario, minha);
    setTimeout(() => { if (pendentes.get(usuario) === minha) pendentes.delete(usuario); }, VALIDADE_MS).unref();
  }

  const resposta = await Promise.race([pendente, new Promise<null>((ok) => setTimeout(ok, prazoMs, null))]);
  if (resposta === null) return falar('Ainda estou consultando os sistemas. Diga continua para ouvir a resposta.');
  pendentes.delete(usuario);
  return falar(resposta);
}

const ECO = '[voz] [Echo Dot, sem tela: responda só com o parágrafo falado, sem detalhes depois. Outras pessoas podem ouvir: não diga CPF, telefone, endereço nem senha]';

async function perguntarNia(usuario: string, dita: string): Promise<string> {
  console.log(`[alexa] ${dita.slice(0, 200)}`);
  const p = await pessoal(USUARIO_ECHO, dita);
  if ('resposta' in p) return simplificarFala(p.resposta.falar ?? paragrafoFalado(p.resposta.texto));
  const { pergunta } = p;
  const tv = rodadaDeVoz(pergunta, 'Echo Dot');
  const evento = (e: AssistantEvent) => tv.evento(e as Parameters<typeof tv.evento>[0]);
  try {
    // Sem credencial do Claude, responde o modelo configurado em LLM_PROVIDER (o motor nativo, por padrão).
    const r = claudeConfigured()
      ? await askClaude(`alexa:${usuario}`, `${ECO} ${pergunta}${anotacoesSobre(USUARIO_ECHO, pergunta)}`, evento, 'low')
      : await askAssistant(`alexa:${usuario}`, `[voz] ${pergunta}`, evento);
    tv.fim(r.text, { modelo: r.model });
    return simplificarFala(paragrafoFalado(r.text));
  } catch (e) {
    tv.fim('⚠️ Falha ao consultar o assistente.', { erro: true });
    throw e;
  }
}

/** POST /api/alexa — `req.body` é o corpo bruto, porque a assinatura vale sobre os bytes recebidos. */
export async function handleAlexa(req: Request, res: Response) {
  const inicio = Date.now();
  try {
    const corpo = req.body as Buffer;
    if (!Buffer.isBuffer(corpo) || !(await pedidoDaAmazon(req, corpo))) return res.status(400).json({ error: 'Assinatura inválida.' });
    const p = JSON.parse(corpo.toString('utf8')) as PedidoAlexa;
    const idade = Math.abs(Date.now() - Date.parse(p.request?.timestamp ?? ''));
    if (!(idade <= TOLERANCIA_MS) || p.context?.System?.application?.applicationId !== process.env.ALEXA_SKILL_ID?.trim()) {
      return res.status(400).json({ error: 'Pedido fora do prazo ou de outra skill.' });
    }
    res.json(await conversar(p, perguntarNia, 6000 - (Date.now() - inicio)));
  } catch (e) {
    console.error('[alexa] pedido recusado:', e instanceof Error ? e.message : e);
    res.status(400).json({ error: 'Pedido inválido.' });
  }
}
