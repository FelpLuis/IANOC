/** Autoteste de anotações, lembretes e rotinas, sem LLM nem conectores: npm run pessoal:selftest */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'pessoal-'));
process.env.DB_PATH = path.join(dir, 'agent.json');
const { pessoal, lerHorario, anotacoesSobre, entregarLembretes, USUARIO_ECHO } = await import('../noc/pessoal.js');

const agora = Date.parse('2026-12-29T15:00:00-03:00');
const quando = (s: string) => { const h = lerHorario(s, agora); return h && [new Date(h.quando - 3 * 3600_000).toISOString().slice(5, 16), h.texto]; };
assert.deepEqual(quando('ligar para a operadora em 20 minutos'), ['12-29T15:20', 'ligar para a operadora']);
assert.deepEqual(quando('ver a OLT daqui a uma hora e meia'), ['12-29T16:30', 'ver a OLT']);
assert.deepEqual(quando('em meia hora de trocar o SFP'), ['12-29T15:30', 'trocar o SFP']);
assert.deepEqual(quando('reunião às 19h30'), ['12-29T19:30', 'reunião']);
assert.deepEqual(quando('reunião às 7 da noite'), ['12-29T19:00', 'reunião']);
assert.deepEqual(quando('reunião às 9'), ['12-30T09:00', 'reunião']); // já passou hoje
assert.deepEqual(quando('reunião amanhã às 16:15'), ['12-30T16:15', 'reunião']);
assert.deepEqual(quando('reunião às 8 horas da manhã amanhã'), ['12-30T08:00', 'reunião']);
assert.deepEqual(quando('almoçar ao meio-dia amanhã'), ['12-30T12:00', 'almoçar']);
for (const s of ['reunião hoje às 9', 'reunião às 25', 'reunião dia 30 às 9', 'reunião sexta às 9', 'ver o 6730', 'backup todo dia às 9']) assert.equal(quando(s), null, s);

const diz = async (u: string, p: string) => { const r = await pessoal(u, p); return 'resposta' in r ? r.resposta.texto : `→${r.pergunta}`; };
try {
  assert.match(await diz('ana', 'Lembre que o rack 3 fica no POP Boqueirão.'), /Anotado, Chefe: o rack 3 fica no POP Boqueirão/);
  assert.match(await diz('ana', 'o que você lembra sobre o boqueirão?'), /rack 3/);
  assert.match(await diz('bia', 'o que você lembra?'), /nada guardado/, 'um usuário não vê o do outro');
  assert.match(anotacoesSobre('ana', 'onde fica o rack da OLT?'), /POP Boqueirão/);
  assert.equal(anotacoesSobre('bia', 'onde fica o rack da OLT?'), '');
  for (const s of ['lembre que a senha da OLT é 123', 'anote que o cpf é 111.222.333-44', 'lembre que o número é 4111 1111 1111 1111']) assert.match(await diz('ana', s), /Não guardo/, s);
  assert.match(await diz('ana', 'lembre que o IP da OLT é 190.111.110.13'), /Anotado/);

  assert.match(await diz('ana', 'Quando eu disser turno, quais alarmes estão ativos'), /Rotina criada/);
  assert.equal(await diz('ana', 'Turno!'), '→quais alarmes estão ativos');
  assert.equal(await diz('bia', 'turno'), '→turno');
  assert.match(await diz('ana', 'quando eu disser notas faça minhas anotações'), /Rotina criada/);
  assert.match(await diz('ana', 'notas'), /2 itens/);

  assert.match(await diz('ana', 'Jarvis, me lembre de ligar para a operadora em 1 minuto'), /Combinado/);
  assert.match(await diz('ana', 'me lembre de ligar'), /Para quando/);
  assert.match(await diz(USUARIO_ECHO, 'me lembre de ligar em 5 minutos'), /Alexa/);
  assert.match(await diz('ana', 'meus lembretes'), /ligar para a operadora/);
  const entregues: string[] = [];
  const entregar = (u: string, r: { texto: string }) => { entregues.push(`${u}: ${r.texto}`); };
  entregarLembretes(new Set(['ana']), entregar);
  entregarLembretes(new Set(['bia']), entregar, Date.now() + 120_000);
  assert.deepEqual(entregues, [], 'antes da hora ou com o dono fora, não entrega');
  entregarLembretes(new Set(['ana']), entregar, Date.now() + 120_000);
  entregarLembretes(new Set(['ana']), entregar, Date.now() + 120_000);
  assert.deepEqual(entregues, ['ana: ⏰ **Lembrete:** ligar para a operadora'], 'uma vez só');

  assert.match(await diz('ana', 'esqueça OLT'), /Apaguei/);
  assert.match(await diz('bia', 'esqueça rack'), /Não tenho nada/);
  // Perguntas normais do NOC seguem intactas.
  for (const s of ['me avise quando a OLT cair', 'quais alarmes estão ativos agora?', 'bom dia', 'resumo do dia', 'cancele a O.S. 123', 'quando eu perdi o link?', 'lembra do 6730?']) assert.equal(await diz('ana', s), `→${s}`);
  assert.match(await diz('ana', 'briefing'), /^Briefing de .*Alarmes/s);
} finally { rmSync(dir, { recursive: true }); }
console.log('✓ Pessoal: anotações, lembretes, rotinas e briefing');
process.exit(0);
