/**
 * Autoteste da skill do Echo Dot, sem Amazon nem LLM: assinatura, conversa e modelo de interação.
 *   npm run alexa:selftest   (precisa do openssl)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assinaturaOk, certificadoConfiavel, conversar, INICIO, urlCertificadoOk } from '../noc/alexa.js';

// Endereço do certificado (exemplos da documentação da Amazon)
for (const u of ['https://s3.amazonaws.com/echo.api/c.pem', 'https://s3.amazonaws.com:443/echo.api/c.pem', 'https://s3.amazonaws.com/echo.api/../echo.api/c.pem']) assert(urlCertificadoOk(u), u);
for (const u of ['', 'http://s3.amazonaws.com/echo.api/c.pem', 'https://notamazon.com/echo.api/c.pem', 'https://s3.amazonaws.com/EcHo.aPi/c.pem', 'https://s3.amazonaws.com/x/c.pem', 'https://s3.amazonaws.com:563/echo.api/c.pem', 'https://s3.amazonaws.com/echo.api/../x/c.pem']) assert(!urlCertificadoOk(u), u);

// Cadeia de certificados e assinatura, com uma autoridade criada na hora
const dir = mkdtempSync(path.join(tmpdir(), 'alexa-'));
try {
  const f = (n: string) => path.join(dir, n);
  const ssl = (...a: string[]) => execFileSync('openssl', a, { stdio: 'pipe' });
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-subj', '/CN=CA teste', '-days', '2');
  const emitir = (nome: string, host: string, dias: string) => {
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f(`${nome}.key`), '-out', f(`${nome}.csr`), '-subj', `/CN=${host}`);
    writeFileSync(f('ext'), `subjectAltName=DNS:${host}`);
    ssl('x509', '-req', '-in', f(`${nome}.csr`), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-out', f(`${nome}.pem`), '-days', dias, '-extfile', f('ext'));
    return readFileSync(f(`${nome}.pem`), 'utf8');
  };
  const raiz = readFileSync(f('ca.pem'), 'utf8');
  const bom = emitir('bom', 'echo-api.amazon.com', '1');
  const cert = certificadoConfiavel(bom, [raiz]);
  assert(cert, 'cadeia válida');
  assert.equal(certificadoConfiavel(bom), null, 'raiz desconhecida');
  assert.equal(certificadoConfiavel(bom + raiz), null, 'raiz desconhecida mandada junto');
  assert.equal(certificadoConfiavel(emitir('outro', 'exemplo.com', '1'), [raiz]), null, 'outro domínio');
  assert.equal(certificadoConfiavel(emitir('velho', 'echo-api.amazon.com', '-1'), [raiz]), null, 'vencido');
  assert.equal(certificadoConfiavel('lixo', [raiz]), null);
  const corpo = Buffer.from('{"a":1}');
  const assinatura = sign('RSA-SHA256', corpo, readFileSync(f('bom.key'))).toString('base64');
  assert(assinaturaOk(cert, corpo, assinatura));
  assert(!assinaturaOk(cert, Buffer.from('{"a":2}'), assinatura), 'corpo alterado');
} finally { rmSync(dir, { recursive: true }); }

// Conversa
const pedido = (type: string, name?: string, value?: string, userId = 'u1') => ({
  context: { System: { user: { userId } } }, request: { type, ...(name ? { intent: { name, slots: { pergunta: { value } } } } : {}) },
});
const fala = (r: unknown) => (r as { response: { outputSpeech: { text: string } } }).response.outputSpeech.text;
const fim = (r: unknown) => (r as { response: { shouldEndSession: boolean } }).response.shouldEndSession;
const feitas: string[] = [];
let liberar = (_: string) => {};
const rapida = async (_: string, p: string) => { feitas.push(p); return `ok: ${p}`; };
const lenta = (_: string, p: string) => { feitas.push(p); return new Promise<string>((ok) => { liberar = ok; }); };

assert.match(fala(await conversar(pedido('LaunchRequest'), rapida, 50)), /na escuta/);
assert.equal(fala(await conversar(pedido('IntentRequest', 'QuantosIntent', 'alarmes ativos'), rapida, 50)), 'ok: quantos alarmes ativos');
assert(fim(await conversar(pedido('IntentRequest', 'PerguntaIntent', 'parar'), rapida, 50)));
assert(fim(await conversar(pedido('IntentRequest', 'AMAZON.StopIntent'), rapida, 50)));
assert.match(fala(await conversar(pedido('IntentRequest', 'AMAZON.FallbackIntent'), rapida, 50)), /Pergunte/);
assert.match(fala(await conversar(pedido('IntentRequest', 'PerguntaIntent', 'x'), async () => { throw new Error('teste'); }, 50)), /Não consegui/);
// Consulta demorada: avisa, não refaz a pergunta, não vaza para outra conta e entrega ao reabrir a skill.
feitas.length = 0;
assert.match(fala(await conversar(pedido('IntentRequest', 'PerguntaIntent', 'relatório'), lenta, 20)), /Ainda estou/);
assert.match(fala(await conversar(pedido('IntentRequest', 'ContinuarIntent'), lenta, 20)), /Ainda estou/);
liberar('pronto');
assert.match(fala(await conversar(pedido('LaunchRequest', undefined, undefined, 'u2'), lenta, 20)), /na escuta/);
assert.equal(fala(await conversar(pedido('LaunchRequest'), lenta, 20)), 'pronto');
assert.deepEqual(feitas, ['relatório']);
assert.match(fala(await conversar(pedido('LaunchRequest'), lenta, 20)), /na escuta/);

// O modelo colado no console da Alexa e o código têm os mesmos intents de pergunta.
const modelo = JSON.parse(readFileSync(new URL('../../../docs/alexa/modelo-pt-BR.json', import.meta.url), 'utf8'));
const comSlot = modelo.interactionModel.languageModel.intents.filter((i: { slots?: unknown[] }) => i.slots?.length);
assert.deepEqual(comSlot.map((i: { name: string }) => i.name).sort(), Object.keys(INICIO).sort());
for (const i of comSlot) if (INICIO[i.name]) assert.deepEqual(i.samples, [`${INICIO[i.name]} {pergunta}`]);

console.log('✓ Echo Dot: assinatura, conversa e modelo de interação');
process.exit(0);
