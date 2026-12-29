# NIA no Echo Dot ("minha nia")

Funciona em qualquer Echo em português, sem modificar o aparelho:

> "Alexa, abre minha nia" → "quais alarmes estão ativos agora?" → "e ontem?" → "parar"
>
> Direto: "Alexa, pergunta para minha nia quantos alarmes estão ativos"

A Alexa transcreve e fala; quem responde é o motor nativo da NIA, com as mesmas consultas do chat
(Zabbix, documentação, IXC, Opa!, GenieACS). Se `/tv` estiver aberta, a pergunta e a resposta aparecem lá.
Conceito inspirado em [giisantes/alexa-claude](https://github.com/giisantes/alexa-claude), sem a AWS no meio.

## Configurar

1. **Skill.** Em <https://developer.amazon.com/alexa/console/ask>, com a **mesma conta Amazon do Echo**, crie uma
   skill *Portuguese (BR)*, modelo *Custom*, hospedagem *Provision your own*.
2. **Modelo.** Em *Interaction Model → JSON Editor*, cole [`modelo-pt-BR.json`](modelo-pt-BR.json), salve e clique em *Build*.
3. **Endpoint.** Escolha *HTTPS*, região padrão `https://nia.updown.com.br/api/alexa`, certificado
   *"My development endpoint has a certificate from a trusted certificate authority"*. Copie o *Skill ID* dessa tela.
4. **Servidor.** Em `/etc/ianoc/ianoc.env` preencha `ALEXA_SKILL_ID=amzn1.ask.skill...`. Depois `sudo systemctl restart ianoc`.
5. **Teste.** Na aba *Test* do console, mude para *Development* e digite "abre minha nia". Depois fale com o Echo.
   Log no servidor: `journalctl -u ianoc -f | grep alexa`.

A porta 443 do servidor precisa aceitar conexões da internet (os endereços da Amazon variam). Não é preciso
ligar `IANOC_ACESSO_PUBLICO`: só `/api/alexa` fica fora do filtro de IP, e recusa todo pedido sem assinatura da Amazon.

## O que saber antes de usar

- **Nunca publique a skill.** Em *Development* só a sua conta Amazon a alcança. Publicada, qualquer pessoa consultaria a rede.
- **Quem estiver perto do Echo pode perguntar**, sem login, inclusive sobre clientes. A NIA fala nome,
  situação do contrato e alarmes; CPF, telefone e endereço não entram na fala. Deixe o aparelho em sala restrita.
- As perguntas e respostas faladas passam pela Amazon.
- **Custo zero:** a conta de desenvolvedor e a skill privada da Amazon são gratuitas, e nenhuma chave de IA é necessária.
  Se o servidor já tiver `ANTHROPIC_API_KEY`, o especialista em engenharia do motor nativo a usa (é pago); `IANOC_DEV_LLM=nao` desliga.
- A palavra de ativação continua sendo a da Alexa: o Echo não aceita "NIA" sozinho, e o nome da skill precisa de duas palavras.
- A Alexa espera só 8 segundos. Se a consulta demorar, a NIA avisa; diga "continua". A resposta fica guardada por 10 minutos.
- Anotações, rotinas e briefing também funcionam ("lembre que…", "briefing"), numa lista única do Echo, que qualquer pessoa perto dele
  ouve. Lembrete com hora, no Echo, é com a própria Alexa.
- Só leitura nos sistemas da rede. Cadastros continuam exigindo a confirmação de um administrador na tela.
