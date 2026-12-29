# Áreas administrativas

Proprietários e administradores acessam três áreas independentes para
configurar serviços externos. Operadores e leitores não recebem acesso a
essas páginas.

## E-mail de conta

Convites e recuperação de senha usam o serviço de e-mail da aplicação, separado
dos canais SMTP de notificações. No Compose, configure `MAIL_MAILER=smtp`,
`MAIL_HOST`, `MAIL_PORT`, `MAIL_SCHEME`, `MAIL_USERNAME`, `MAIL_PASSWORD`,
`MAIL_FROM_ADDRESS` e `MAIL_FROM_NAME` no ambiente da instalação e recrie os
serviços da aplicação. Use um remetente e uma conexão SMTP apropriados para o
provedor. A senha deve ser mantida fora do repositório.

O modo padrão `log` não entrega e-mails. Enquanto não houver transporte de
entrega configurado, novos convites são bloqueados e links de redefinição não
são registrados em logs. Um erro de transporte após a criação do usuário é
informado ao administrador; após corrigir o envio, use a recuperação de senha.

## Integrações

**Integrações** conecta fontes de inventário LibreNMS e NetBox em modo
somente leitura. Identidade, IP, local, tags e estado podem ser
sincronizados, mas credenciais, drivers e agendas de coleta permanecem sob
controle do NetKeep.

Cada fonte pode filtrar por nome exato de local e de tag, sem diferenciar
maiúsculas de minúsculas. Os dois filtros devem corresponder quando preenchidos.
No LibreNMS, as tags disponíveis para esse filtro são o tipo e o sistema
operacional informados pela API; no NetBox, são as tags do equipamento.
Equipamentos já importados que não passam no filtro deixam de receber
atualizações dessa fonte e não são marcados como ausentes apenas por causa do
filtro. Removê-los da origem continua sujeito ao prazo de ausência configurado.

Por padrão, IPs duplicados são sinalizados como conflito. Opcionalmente, uma
fonte pode vincular um novo registro a um único equipamento existente com o
mesmo IP literal. A fonte original continua responsável pelos atributos e pelo
estado do equipamento; a fonte vinculada não altera credenciais, aprovações,
coletas ou histórico. Se o IP do registro vinculado mudar, o vínculo é
removido e o registro passa pela aprovação normal. Conflitos já existentes
podem ser conciliados em **Integrações**: escolha o equipamento a manter e
confirme o arquivamento do duplicado. As configurações de acesso do duplicado
não são transferidas. Seus backups e coletas continuam vinculados ao registro
original e aparecem no histórico do equipamento principal. Na tela de
configurações, abra o histórico anterior para consultar, comparar ou baixar as
versões Git originais. A conciliação aguarda o término de coletas em andamento
ou na fila antes de arquivar o registro.
Desativar a opção impede novos vínculos, mas preserva vínculos existentes.
As tags recebidas são acrescentadas; remover uma tag na origem não a remove do
NetKeep automaticamente.

Uma sincronização que falha mantém a fonte configurada e apresenta somente uma
mensagem segura. O estado e a auditoria registram um código estável, sem corpo
de resposta, token, URL sensível ou detalhes de transporte da origem externa.
Revise conectividade, token e permissões da fonte antes de tentar novamente.

## Notificações

**Notificações** gerencia canais Webhook, Telegram e E-mail/SMTP. O resumo
mostra canais ativos, pausados e com falha no último teste. Cada canal define
os eventos atendidos e pode ser testado mesmo enquanto estiver pausado.

Tokens, senhas, segredos HMAC e erros internos não são devolvidos ao
navegador. Pausar um canal preserva sua configuração e impede alertas
operacionais até uma nova ativação.

## Proteção de dados

**Proteção de dados** reúne backups completos criptografados em armazenamento
local, S3 ou Google Drive e espelhamento para um repositório Git privado. Backups são
criptografados antes do armazenamento. O método de recuperação deve ser
guardado fora do NetKeep.

O resumo mostra destinos ativos, pausados e com falha na última execução.
Cada cartão informa o último estado e horário conhecido, permite iniciar a
operação correspondente e preservar a configuração ao pausar o destino.
Destinos pausados não executam backups ou espelhamentos.

As ações de criação, ativação, pausa, backup e espelhamento exigem confirmação
de senha e são registradas na auditoria sem incluir configurações secretas,
erros internos ou credenciais.

## Segurança das coletas

O NetKeep, e não o scheduler nativo do Oxidized, controla filas, prioridades,
retries e concorrência. Em **Sistema**, o card vermelho apresenta o risco atual
e a capacidade estimada:

- intervalo de 300 a 899 segundos: alto risco;
- intervalo de 900 a 3.599 segundos: atenção;
- concorrência de 6 a 10: atenção;
- concorrência de 11 a 20: alto risco e reautenticação;
- timeout de 61 a 180 segundos: atenção;
- timeout de 181 a 300 segundos: alto risco.

O limite padrão é cinco coletas globais e duas por site. Aumentar concorrência
não faz o motor compensar atrasos automaticamente. Se o ciclo estimado não
couber no menor intervalo, aumente o intervalo, distribua sites ou investigue
timeouts antes de aumentar conexões.

A coleta manual mostra destino, transporte, driver, estado, última coleta e
próximo horário permitido. Operadores sempre respeitam o cooldown de cinco
minutos. Proprietário e administrador podem forçar somente após reautenticação
e confirmação do risco. Depois da confirmação, o NetKeep aciona o dispatcher
sem aguardar o próximo minuto do scheduler. A fila continua persistente e o
scheduler permanece como recuperação caso o job imediato não seja processado.

## Aprovação de equipamentos

Criação manual por operador, CSV, LibreNMS e NetBox produz rascunhos
desativados. Proprietário ou administrador deve conferir e aprovar:

- hostname/IP e endereços DNS resolvidos;
- porta e transporte;
- perfil de credencial;
- driver revisado;
- fingerprint da chave SSH.

Mudanças nesses valores revogam automaticamente a aprovação e pausam coletas.
Uma alteração de chave SSH nunca é aceita silenciosamente.

Se o NetKeep não conseguir alcançar o serviço SSH ou obter a chave do host, a
aprovação falha com uma mensagem segura e o equipamento permanece desativado e
pendente. Verifique rota, firewall, porta e serviço SSH antes de tentar
novamente. A verificação da chave nunca é ignorada.

## Histórico e diagnóstico por equipamento

A tela de edição separa **Configuração** e **Coletas**. Todos os papéis podem
consultar a lista paginada de 25 execuções, filtrar por status, origem e período
e acompanhar a timeline segura. A lista informa solicitante, tentativa,
horários, duração, execução anterior de um retry, motivo seguro e estado do
trace. Referências do motor, mensagens técnicas e contexto interno aparecem
somente para proprietário e administrador.

Enquanto uma execução está ativa, o navegador acompanha eventos e status por
SSE. O stream aceita `Last-Event-ID`, envia heartbeat a cada dez segundos,
encerra em 30 segundos ou ao concluir e reconecta automaticamente. Há limite de
dois streams simultâneos por usuário e execução. O botão de atualização é o
fallback manual quando a conexão ao vivo estiver indisponível.

Uma falha de produção registra timeline e categoria sanitizada, mas nunca cria
trace bruto automaticamente. Para investigar, proprietário ou administrador
deve confirmar a senha nos últimos cinco minutos, digitar `DIAGNOSTIC` e iniciar
um novo diagnóstico. O pedido é rejeitado se o equipamento estiver desativado,
sem aprovação técnica vigente ou com outra execução ativa. O sandbox revalida
DNS, política de segurança e chave SSH e usa a credencial, driver e timeout
atuais sem criar commit ou `BackupRun` de produção.

O trace bruto pode conter configuração integral, senhas, tokens e comunidades.
Ele é limitado a 5 MiB, criptografado em stream antes de tocar o volume
persistente e expira após 24 horas. Visualização e download exigem nova
confirmação de senha, são auditados e respondem com `no-store`. Nunca copie um
trace para issue, chat ou armazenamento não protegido.

Execuções e eventos terminais são removidos após 30 dias. Essa retenção não
remove commits do Git, backups completos nem eventos de auditoria. A limpeza é
agendada de hora em hora e também pode ser executada localmente:

```bash
docker compose exec app php artisan netkeep:prune-collection-diagnostics
```

As categorias seguras conhecidas cobrem autenticação, conexão recusada,
timeout de conexão, limite total da coleta, prompt não detectado, mudança de
chave SSH, erro de driver, falha do motor, histórico Git indisponível e
configuração não persistida.

O sucesso informado pelo motor não é suficiente para marcar o equipamento como
saudável. O hook `post_store` solicita a verificação direcionada do repositório
e o reconciliador periódico funciona como fallback. A execução só termina com
sucesso quando uma versão permanente é confirmada no Git. Se o repositório
compartilhado não puder ser lido ou não contiver uma versão, a execução falha
com uma categoria segura e segue a política normal de retry.

Na lista de equipamentos, **Configurações** abre o histórico Git permanente e
**Coletas** abre diretamente a timeline operacional. Se o histórico estiver
indisponível, a página mostra um alerta explícito e desativa o download, sem
exibir comando, caminho do volume ou saída do Git.

## Atualizações do NetKeep

Somente o proprietário acessa **Atualizações**. A confirmação de senha ocorre
em uma requisição separada; depois dela, o navegador envia exatamente um pedido
com UUID idempotente. A senha não integra o payload final nem é mantida para
retry. Reenvios do mesmo UUID recuperam a operação existente em vez de criar
outro snapshot, job ou evento de auditoria.

O estado fica no PostgreSQL e aparece na página e em um banner global enquanto
o proprietário navega. Reload e reinício do contêiner `app` não apagam a
operação. A interface mostra etapa, tempo decorrido, último progresso, duração
esperada, reconexão e possível stall. O reconciliador consome estados atômicos
do updater a cada dez segundos; a detecção de stall é informativa e nunca
dispara outra operação automaticamente.

Falhas exibem uma categoria sanitizada e uma referência estável. Não são
mostrados logs, comandos, paths, respostas do daemon ou detalhes internos. O
resultado de sucesso, falha ou recuperação necessária permanece visível até o
proprietário usar **Dispensar status**. Reautenticação, criação e reconhecimento
são auditados sem senha ou dados do manifesto.

## Tokens de API e aprovações

Consulte o [guia do MCP](MCP.md) para configurar um cliente por HTTP ou stdio.

Em **Preferências → Tokens de API**, informe um nome que identifique o cliente
e selecione os escopos necessários. **Selecionar apenas leitura** substitui a
seleção pelos escopos de leitura disponíveis para seu perfil. A validade padrão
é de 90 dias, com limite de 1 a 365 dias. Para restringir a origem, informe
até 16 redes em CIDR, uma por linha, como `192.0.2.0/24`. Sem essa restrição,
o token aceita qualquer origem permitida pela instalação.

Clique em **Criar token** e confirme a senha se solicitado. Se voltar ao
formulário após a confirmação, envie a solicitação novamente. Copie o token
completo para o cofre de segredos do cliente. O painel só exibe o valor uma
vez. Use-o no cabeçalho `Authorization: Bearer <token>` por HTTPS.

Cada usuário pode manter até 25 tokens. Confira o último uso e o IP antes de
revogar um token. A revogação interrompe o acesso imediatamente. Se perder o
valor, revogue o token e crie outro. O proprietário também pode consultar e
revogar tokens de outros usuários, sem ver os segredos.

Em **Operação → Aprovações**, o proprietário e os administradores podem
analisar ações sensíveis solicitadas pela API ou pelo MCP, como aprovar um
equipamento, revogar sua aprovação ou forçar uma coleta. O contador inclui
apenas solicitações pendentes dentro do prazo de 60 minutos.

Confira o equipamento, o motivo, o solicitante, o cliente e o IP de origem.
Use **Rejeitar** para recusar a ação ou **Aprovar** para autorizar a execução.
A aprovação exige confirmação recente da senha. Se o painel pedir a senha,
volte à solicitação e confira se ainda está pendente antes de aprovar.
O NetKeep revalida as permissões e o estado do equipamento antes da execução.
Consulte **Decisões recentes** para verificar o resultado ou a mensagem de falha.

## Acesso à API por domínio e IP

Use HTTPS no domínio canônico com o certificado habitual. Proprietário e
administrador podem confirmar a senha e salvar até oito endereços em
**Sistema > Endereços IP da API**. Separe os IPs por vírgulas, sem portas,
colchetes ou nomes DNS. A alteração gera `system.api_addresses.updated`.
Os IPs adicionais servem somente `/api/*`, `/mcp`, `/mcp/*`, `/oauth/*` e
`/.well-known/*`. O IP canônico continua atendendo o painel.

Baixe a raiz da CA interna em **Sistema** por uma conexão confiável. Confira
a impressão digital e importe o certificado nas autoridades confiáveis do
cliente conforme o [guia de instalação](INSTALL.md#https-para-clientes-da-api).
Para uma chamada isolada, use
`curl --cacert netkeep-root-ca.crt https://192.0.2.10/api/v1`.

A exceção `http_ip_api` fica desativada por padrão. Somente o proprietário
pode habilitá-la para API e MCP em IPs cadastrados ou no IP canônico.
Informe de 1 a 16 redes de origem, por exemplo `198.51.100.0/24, 2001:db8:1::/64`.
O servidor considera o IP da conexão. Se houver NAT ou proxy, vários clientes
podem compartilhar esse IP. O evento `security.http_ip_api.used` registra no
máximo um uso por IP a cada hora. HTTP expõe tokens e dados a leitura e
alteração. Restrinja o uso a uma rede isolada e desative a exceção assim que
possível. OAuth e seus metadados sempre exigem HTTPS.

## Inventário e coletas pela API

Consulte os campos e escopos no [contrato OpenAPI](api/openapi.json). Sob
`/api/v1`, use `/sites`, `/device-groups` e `/tags` para o catálogo. O
`PATCH` altera o nome. Excluir um site desvincula os equipamentos e preserva
seu histórico. Em `/credentials`, envie segredos somente na criação ou troca.
A leitura indica a presença de cada segredo pelos campos `has_*`. Um perfil
em uso precisa ser desvinculado antes da exclusão.

Em `/models`, edite rascunhos guiados. A edição de Ruby bruto continua no
painel com reconfirmação de senha. As solicitações `publish` e `test` ficam
vinculadas à versão pedida. Se a versão mudar, consulte o novo conteúdo antes
de solicitar outra aprovação. O teste exige o identificador de um equipamento
aprovado, habilitado e associado ao modelo.

Use `devices:read` para consultar `/collection-runs/{run}` pelo UUID e percorrer
`/events` com `cursor`. Diagnósticos e exportações exigem `devices:approve` e
aprovação no painel. Com `approvals:read`, consulte a URL de acompanhamento
retornada em `Location`. Após a aprovação do `trace-export`, faça um GET no
caminho assinado de `result.download_url` no mesmo servidor, usando o token
original. O link vale por 15 minutos e só pode ser usado uma vez. Proteja o
arquivo baixado, pois o trace bruto pode conter dados sensíveis.

## Recursos perigosos

**Sistema > Recursos perigosos** concentra as exceções ao modo seguro:

- Telnet;
- modelos Ruby arbitrários;
- drivers não revisados;
- login HTTP por IP;
- API e MCP por IP via HTTP com restrição de origem;
- atualização automática integrada com janela, snapshot obrigatório e socket
  Docker isolado no updater.

Somente o proprietário pode alterar essas opções. Habilitar exige confirmação
de senha recente, texto exato e auditoria. Telnet ainda precisa ser autorizado
por equipamento. O estado inseguro deve permanecer visível enquanto a exceção
estiver ativa.

## Clientes MCP e OAuth

O proprietário e os administradores acessam **Clientes MCP** pelo menu ao lado de **Aprovações** ou pela página de tokens de API. Copie a URL do MCP para o aplicativo. Se ele solicitar a descoberta do servidor OAuth, copie também a URL dos metadados.

Para cadastrar um cliente manualmente, informe o nome e até cinco URIs de redirecionamento, uma por linha. Use HTTPS. HTTP só é aceito em endereços de loopback. Confirme a senha quando solicitado. O cadastro pelo painel já fica aprovado. Copie o identificador exibido abaixo do nome para configurar o aplicativo.

Se ativar o autocadastro, cada novo cliente fica bloqueado até a aprovação. Confira o nome e todas as URIs antes de aprovar. A aprovação permite solicitar acesso. Cada pessoa ainda precisa entrar no NetKeep, conferir a conta, o domínio de retorno e as permissões e escolher **Autorizar** ou **Cancelar**. O cliente deve usar o fluxo de código de autorização com PKCE S256. Ações sensíveis exigem aprovação no painel e ações críticas nunca ficam disponíveis.

A tabela mostra os tokens ativos e a última emissão entre eles. **Revogar** encerra todas as sessões daquele cliente para todas as pessoas. Depois de aprová-lo novamente, cada pessoa precisa autorizar uma nova sessão.
