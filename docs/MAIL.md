# E-mail de contas e alertas

## Contas

Convites, recuperação de senha e avisos de alteração de endereço usam o
transporte da instalação. Escolha o provedor em `MAIL_MAILER` e informe um
remetente autorizado em `MAIL_FROM_ADDRESS`. Mantenha os segredos fora do Git
e dos logs. Restrinja o acesso ao ambiente do Compose e ao cache do Laravel.

| Valor      | Configuração adicional                                                    | Aceite do serviço                                                      |
| ---------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `smtp`     | `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_SCHEME` | O servidor aceita o envio na sessão SMTP                               |
| `resend`   | `RESEND_API_KEY`                                                          | HTTP 200 com identificador                                             |
| `sendgrid` | `SENDGRID_API_KEY`                                                        | HTTP 202 no serviço global                                             |
| `mandrill` | `MANDRILL_API_KEY`                                                        | Estado `sent` ou `queued` com identificador do Mailchimp Transactional |

Use SMTP com STARTTLS na porta 587 ou SMTPS na 465, conforme o servidor.
`MAIL_REQUIRE_TLS` é verdadeiro por padrão. Reserve o valor falso para um
simulador local isolado. O valor inicial `log` bloqueia a criação de convites
e o envio de links de recuperação. Também são bloqueados os transportes
sem entrega em grupos de fallback e URLs de transporte incompatíveis.

Depois de alterar a configuração, recrie os serviços da aplicação na janela
de manutenção da instalação para regenerar o cache. Verifique em Usuários o
transporte ativo. Uma conta ativa, sem primeiro login, pode receber outro
convite após confirmação de senha do administrador. O proprietário não
participa desse fluxo. O pedido público de recuperação usa a mesma resposta
para endereço desconhecido, serviço indisponível e envio aceito.

## Alertas

Em Notificações, crie um canal de Telegram, webhook, SMTP ou API de e-mail.
Para API, forneça uma chave de envio restrita, um remetente autorizado e
um destinatário. A chave de um canal é independente da chave da instalação.
As chaves dos canais são criptografadas no banco e omitidas da interface.
Para substituí-las, confirme a senha recentemente e preencha a nova credencial.
Deixe o campo vazio para mudar apenas os eventos. A rotação invalida o último
teste. Um teste manual pode enviar mesmo se o canal estiver pausado.

A lista de eventos inclui mudança de chave SSH e alteração fora da janela
de manutenção. Siga o processo de nova aprovação antes de retomar coletas
após uma mudança de chave. Os alertas de revisão não carregam o conteúdo do
arquivo de configuração.

A fila cria uma entrega por alerta e canal, com até cinco tentativas.
O registro operacional contém estado, número de tentativas e motivo resumido.
O histórico de entregas expira em 90 dias. O teste manual aparece separado do
último envio operacional. Se o serviço já aceitou uma mensagem e a resposta
se perdeu, pode haver duplicação no provedor. O Resend também recebe uma chave
de idempotência por entrega. A confirmação de leitura ou chegada à caixa do
destinatário exige evidência independente.

## Verificação

Use o Mailpit e simuladores em ambiente descartável. Para um teste real,
confirme o domínio, o destinatário autorizado e os limites do provedor. Compare
o estado no painel, o registro do provedor e o recebimento. Nunca copie links
de recuperação, corpos de mensagens ou credenciais para registros de suporte.

Consulte o [envio do Resend](https://resend.com/docs/api-reference/emails/send-email)
e sua [idempotência](https://resend.com/docs/dashboard/emails/idempotency-keys),
o [Mail Send do SendGrid](https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send)
e o [envio do Mailchimp Transactional](https://mailchimp.com/developer/transactional/api/messages/send/).
