# Changelog

Todas as mudanças relevantes serão registradas aqui. O projeto segue
[Semantic Versioning](https://semver.org/).

## [Não publicado]

### Correções

- Cada rota do painel passa a ter o próprio limite de requisições por pessoa. Antes, todos os limites somavam no mesmo contador: depois de salvar uma credencial, um equipamento e um destino, o botão **Backup** e o envio da restauração respondiam 429 já na primeira tentativa.
- Quando um limite é atingido no painel, a página atual mostra quantos segundos faltam, em vez da tela de erro 429. A API, o MCP e a entrada continuam respondendo 429.

## [1.3.0] - 2026-12-29

### API

- Servidor MCP em `/mcp` e por stdio no serviço `app`. As ferramentas são geradas do OpenAPI e respeitam os escopos, a função e as aprovações do painel. A auditoria registra a origem `mcp`.
- Nova API REST em `/api/v1`, descrita em OpenAPI 3.1 (`docs/api/openapi.json`). Cada pessoa cria tokens pessoais com prefixo `nk_`, escopos limitados à própria função, validade obrigatória de até 365 dias e redes de origem opcionais. Os tokens são revogados quando a senha, a função ou o status da conta mudam.
- Erros seguem o RFC 9457, listas usam paginação por cursor, criações aceitam `Idempotency-Key` e alterações aceitam `If-Match`. A API não usa cookies nem CORS, limita requisições por token e registra a origem `api` na auditoria.
- A API cobre equipamentos, coletas, configurações e revisões de mudança, sites, grupos, etiquetas, perfis de credenciais, modelos guiados, inventários, notificações, proteção de dados, usuários, auditoria, sistema, atualizações e a saúde da coleta. Segredos são somente de escrita.
- Ações sensíveis feitas pela API criam uma solicitação que expira em 60 minutos e só executa depois da aprovação no painel, com confirmação de senha: aprovação e revogação de equipamentos, coleta forçada, diagnóstico, exportação de trace, publicação e teste de modelos, destinos, backups e espelhamento da proteção de dados, usuários e convites e configurações do sistema. A exportação de trace gera um link de uso único, válido por 15 minutos para o token solicitante.
- Transferência de propriedade, recursos perigosos, atualizações do NetKeep e restauração nunca são oferecidas pela API.
- Clientes MCP remotos se conectam por OAuth 2.1 com código de autorização e PKCE S256. Os tokens de acesso valem uma hora, o refresh token é trocado a cada uso e os escopos ficam limitados à função de quem autorizou. O servidor publica os metadados RFC 8414 e RFC 9728 e confere o recurso (RFC 8707). O registro dinâmico de clientes fica desligado por padrão, e clientes registrados ficam bloqueados até a aprovação de um administrador. O serviço `init` gera as chaves RSA do OAuth uma única vez.

### Segurança

- **Aprovações** mostra os valores atuais e os solicitados de cada pedido, com segredos apenas indicados como alterados. Pedidos de equipamento ficam presos ao endereço, à porta, ao transporte, às credenciais e ao modelo do momento do pedido. Só decide quem tem pelo menos a função de quem pediu, e a execução para se o token expirou ou se a sessão OAuth foi revogada.
- A troca de protocolo, host ou porta de uma fonte de inventário exige um novo token na API e no painel.
- O MCP ignora cookies do Passport e aceita por HTTP apenas tokens pessoais válidos nas redes autorizadas.
- A API confere escopos, função e limites de requisições antes de repetir uma resposta. A chave de idempotência fica vinculada ao token e, no OAuth, também ao cliente. Alterar a consulta da URL exige outra chave.
- Sistema permite cadastrar até oito IPs para acesso à API por HTTPS e baixar a raiz da CA interna. A exceção para API e MCP por HTTP exige redes de origem autorizadas e registra o uso em auditoria. OAuth exige HTTPS.

### Interface

- Em **Clientes MCP**, o proprietário e os administradores gerenciam cadastros e revogam sessões. Na autorização OAuth, cada pessoa confere o aplicativo, o destino e as permissões solicitadas.
- Em **Preferências**, cada usuário pode criar e revogar tokens de API com escopos, validade e redes de origem. O proprietário também pode revogar tokens de outros usuários.
- **Aprovações** mostra aos administradores e ao proprietário as solicitações da API e do MCP, o total pendente no menu lateral e as decisões recentes.
- O menu lateral passa a ter os grupos Operação, Inventário, Administração e Conta.
- O tema escuro usa o mesmo azul-marinho da barra lateral em todas as telas, incluindo os blocos de código.
- Login, configuração inicial, ativação do TLS e restauração mostram o logotipo verde do NetKeep. No celular, a barra superior também mostra a marca.
- Os indicadores do painel, das notificações e da proteção de dados usam o mesmo cartão. Falhas e atrasos ficam vermelhos ou amarelos só quando há ocorrências.
- Os painéis de risco de coleta ficam neutros enquanto os valores são normais e mudam de cor só em caso de alerta. Os botões para habilitar recursos perigosos usam contorno vermelho.
- Preferências da conta e trace de diagnóstico usam o mesmo cabeçalho das demais páginas.
- Os campos de arquivo mostram o botão e o nome do arquivo no idioma da interface.
- Em telas menores, a lista de equipamentos tem um atalho para o formulário de novo equipamento.
- O link **Documentação** do menu lateral abre a documentação em [netkeep.dev/docs](https://netkeep.dev/docs/), no idioma do usuário.

### Documentação

- O README aponta para o site oficial [netkeep.dev](https://netkeep.dev) e para a demonstração [demo.netkeep.dev](https://demo.netkeep.dev).
- Os contatos passam a ser `keep@netkeep.dev` e, para suporte comercial, `support@netkeep.dev`, também nos metadados dos pacotes e das imagens Docker, que ganham o rótulo `org.opencontainers.image.url`.
- O guia de idiomas inclui o francês e seus cabeçalhos de CSV.

### Correções

- A página inicial lista o francês entre os idiomas disponíveis.
- A página de restauração abre para visitantes sem erro e, para o proprietário conectado, oferece o retorno ao painel.
- Atualizações, catálogos, auditoria, ativação do TLS, edição de equipamento e histórico de coletas não ultrapassam a largura da tela no celular ou no tablet.
- No login com 320 px, o seletor de idioma não cobre mais o logotipo. Na configuração inicial, ícone e rótulo ficam na mesma linha.
- A auditoria traduz todas as ações registradas e mostra o tipo do objeto por nome, em vez da classe interna.
- Contagens usam singular e plural corretos nos quatro idiomas, e as telas dizem "equipamentos" em vez de "nós".
- O código de dois fatores tem rótulo acessível, os blocos de código com rolagem recebem foco pelo teclado e os textos de alerta têm contraste suficiente.
- O exemplo de domínio e o idioma padrão do convite seguem o idioma da interface.
- O modelo guiado baseado em `junos` volta a ser salvo com o comando aprovado `show configuration | display set`. Outros comandos com `|` continuam recusados.
- A dica da tela de cadastro usa `docker compose exec`, como o guia de instalação, para obter o token de instalação.
- Depois da configuração inicial, as páginas abertas por IP carregam estilos e scripts do próprio endereço, em vez do domínio canônico bloqueado pela política de segurança.
- A configuração inicial enviada por IP leva ao painel no endereço canônico, em vez de permanecer na tela de configuração.

## [1.2.0] - 2026-12-28

### Idiomas

- Interface em francês. A opção **Français** aparece no seletor de idioma, no cadastro de usuários e no idioma padrão do sistema. Mensagens do servidor, validação, e-mails de senha e cabeçalhos de CSV também foram traduzidos, e a importação de CSV aceita cabeçalhos em francês.

### Segurança

- Dependências PHP atualizadas, incluindo Laravel 13.49, Fortify 1.45, Symfony 8.2.2, Guzzle 8.9.1 e passkeys 0.3.1. O `composer audit` passou de 43 alertas em 14 pacotes para nenhum.
- A opção "Lembrar de mim" passa a durar 30 dias, em vez dos 400 dias padrão do framework. Na atualização, as sessões lembradas existentes expiram, e quem usava a opção entra novamente uma vez.
- O login também é limitado por endereço IP (30 tentativas por minuto) e por conta (50 por hora), além do par conta e IP. A autenticação por chave de acesso continua disponível.
- O domínio canônico em HTTPS envia `Strict-Transport-Security` por 180 dias. Endereços IP e outros hosts não recebem o cabeçalho, e os subdomínios não são incluídos.
- A alteração do e-mail de uma conta encerra as sessões dessa conta. Na edição da própria conta, a sessão atual continua aberta.
- Senhas com hash antigo são atualizadas para o algoritmo e o custo atuais no próximo login.
- As rotas de arquivos privados do disco local ficam desativadas, porque o NetKeep não emite URLs assinadas de armazenamento.
- A autenticação em dois fatores continua opcional.
- Imagens atualizadas para os alertas publicados em 28 de dezembro: FrankenPHP 1.14.3 com PHP 8.4.29 e Go 1.27.5; Docker Compose do atualizador recompilado com `golang.org/x/net` 0.65.0 (revisão `v5.8.1+netkeep.2`); rubyzip 3.10.1 no motor; PostgreSQL 18.7 com a reconstrução de 19 de dezembro da imagem oficial, que corrige pacotes do Debian. A versão do PostgreSQL e o formato dos dados não mudam.
- `egulias/email-validator` 4.0.7 corrige injeção de comandos SMTP e uso quadrático de CPU na validação de e-mails. `league/commonmark` 2.12.0 limita a extensão de incorporação, que o NetKeep não usa.

### Plataforma

- Atualização do motor para o Oxidized 1.0.0 (imagem `1.0.0-r1`), com oxidized-web 0.19.0. O adaptador do NetKeep passa a identificar os nós por grupo e nome, como o motor. Os modelos SR Linux e Sofinet entram no catálogo.
- O Oxidized 1.0.0 removeu o modelo `supermicro`. Equipamentos existentes com esse modelo continuam usando o EdgeCOS, como na 0.38.1, sem nova aprovação.
- A suíte do motor inclui os testes de nós, worker, codificação e refinamentos da 1.0.0: 247 testes e 1.148 asserções.

### Correções

- Os modelos guiados geravam Ruby inválido por causa de um retorno de carro literal e não passavam na validação de publicação. A migração regenera os modelos guiados a partir das definições salvas. Os publicados são regravados no motor sem alterar a aprovação dos equipamentos.
- Prompts, comentários e filtros não ASCII dos modelos guiados usam literais binários, exigidos pelo Oxidized 1.0.0. A validação de Ruby lê os modelos em UTF-8, como o motor.
- Uma falha inesperada ao agendar um equipamento interrompia o agendamento dos demais. A falha é registrada e os outros equipamentos continuam. O período de espera entre coletas não gera registro.
- Ações que pedem senha recente, como coleta forçada, restauração e modelos personalizados, voltam à página de origem depois da confirmação. Requisições JSON recebem `423`.
- A URL canônica é lida uma vez por requisição e atualizada quando a organização muda.
- A conciliação de backups falhava enquanto o Oxidized reiniciava, por exemplo após uma restauração ou atualização, e registrava erro no agendador. Agora ela aguarda a execução do minuto seguinte. A verificação do log do agendador no laboratório de ponta a ponta não detectava essas falhas e foi corrigida.
- A consulta de atualizações agendada falhava numa instalação nova antes da configuração inicial, e também quando uma consulta manual estava em andamento. Nos dois casos, ela passa a aguardar a próxima execução sem registrar erro.

### Código

- Remoção de código sem uso: verificação de e-mail, que nunca foi ativada, rotas geradas pelo Wayfinder (substituídas por URLs diretas), cerca de 20 componentes e layouts, pacotes Radix sem uso, o cálculo de risco duplicado no servidor e textos de tradução órfãos.
- Componentes compartilhados para campos de formulário, seletores, campos de cadastro e edição de equipamentos, paginação, indicadores de risco, campos de criptografia e acompanhamento de atualizações, além de utilitários para gravação atômica de arquivos, consultas PDO de valor único, confirmação de senha recente e validação de URLs de releases.
- O filtro de origem do histórico de coletas não oferece mais "teste de modelo", que nenhuma versão atual cria. Execuções antigas desse tipo continuam visíveis e filtráveis pela API.

### Desempenho

- O agendador não consulta mais o cache a cada 100 ms. Os comandos de atualização, inventário, espelho Git e atualização automática só iniciam um processo quando há trabalho. Em ensaio de 3 minutos sem atividade, a CPU do agendador caiu 63% e as transações do PostgreSQL caíram de 10.270 para 242.
- A conciliação de backups não lê o histórico Git de cada equipamento enquanto o HEAD e o conjunto de equipamentos ativos não mudam. Uma verificação completa é feita pelo menos a cada hora.
- Índice em `backup_runs (device_id, git_commit)`, resumo de atualização do proprietário calculado só quando enviado, workers sem leitura dos sinais de pausa e reinício e reciclagem dos workers a cada hora.
- Limpeza diária das entradas expiradas do cache e dos jobs com falha há mais de 30 dias.
- As verificações de saúde dos motores usam `curl` em vez de Ruby. Cada verificação passou de 51 para 7 ms de CPU, e a pilha completa sem atividade gastou 24% menos CPU.

### Compatibilidade

- Modelos personalizados em Ruby bruto com texto não ASCII em expressões regulares ou concatenações precisam de literais binários, por exemplo `"é".b`. Revise-os antes de atualizar.
- Os modelos guiados regenerados com literais binários não funcionam no motor 0.38.1 se a saída tiver texto não ASCII. Depois de um retorno manual à 1.1.0, publique-os novamente.
- A 1.1.0 não reconhece o francês. Antes de um retorno manual, troque para outro idioma os usuários e a organização que usam francês. Caso contrário, eles verão a interface em inglês.

## [1.1.0] - 2026-12-13

### Adições

- Cobertura e capacidade de coleta por site, com filtros de atraso e falha.
- Revisão de alterações Git com janela de manutenção, chamado e reconhecimento auditado.
- Ensaio isolado de restauração com verificação do PostgreSQL e Git e importação do resultado.
- Cópias cifradas no Google Drive, retenção mínima por destino e conferência do SHA-256.
- Configuração de alertas e e-mails de conta por SMTP, Resend, SendGrid e Mailchimp Transactional. O inventário de canais inclui tentativas de entrega.
- Aviso de mudança da chave SSH e exigência de nova aprovação do equipamento.

### Correções

- Retomada de rollback interrompido, preservação da manutenção de outra operação e validação de todas as partes SQL.
- Redução do pico de memória no catálogo enviado ao Oxidized com leitura de 500 equipamentos por lote.
- Correlação dos eventos do Oxidized após filas longas e retentativas. A recarga mantém os pedidos pendentes para configurações aprovadas sem alteração.
- Processamento de backups e notificações em filas próprias e sincronização de inventário em segundo plano.
- Isolamento das credenciais, imagens e volumes do laboratório de inventário, sem acesso ao socket Docker nos contêineres.
- Proteção do histórico ao reutilizar um IP e recusa de páginas incompletas ou arquivos de inventário truncados.
- Ativação de HTTPS por IP em instalações novas e melhorias de acessibilidade no painel e na tela de sistema.

### Plataforma e publicação

- Atualização do Oxidized para 0.38.1 com modelos nativos, oxidized-web 0.19.0 e testes de regressão.
- Atualização do PostgreSQL para 18.7 e da ferramenta de compilação Go para 1.27.5.
- Correções de segurança de PHP, dependências da aplicação e ferramentas de desenvolvimento.
- Migração assistida da v1.0.13 com preparação do updater por script assinado e início pelo proprietário no painel. A atualização pelo terminal permanece disponível. As duas opções exigem backup externo e mantêm o rollback automático desativado. Consulte o [guia de atualização](docs/UPGRADE.md).

## [1.0.13] - 2026-11-06

### Fixed

- Backports dos 26 modelos de equipamentos alterados no Oxidized desde 0.37.0, incluindo Cisco FTD e VSOL OLT;
- melhorias na ocultação de credenciais, prompts, paginação e remoção de dados transitórios;
- compatibilidade HTTP e rubyzip para a coleta do Cisco FTD;
- correção de mutabilidade das strings na classe base de modelos;
- catálogo de modelos atualizado e testes de regressão upstream integrados ao CI.

### Changed

- PAN-OS API coleta a configuração aplicada por padrão. Para preservar a exportação da configuração candidata, use `panos_api_candidate: true` nas variáveis do equipamento;
- imagem Oxidized publicada como `0.37.0-r10`, mantendo a base estável 0.37.0 e fixando os backports no commit `76e630b70e04901a48eda3bf14a7773d94d7a482`.

## [1.0.12] - 2026-11-05

### Fixed

- Contraste dos links da barra lateral e das opções de tema, e nome acessível do seletor de idioma;

- Edição do proprietário preservando o papel e rótulos dos administradores;
- importação CSV atômica, com rejeição de linhas com colunas excedentes;
- sincronização de inventário preserva a saúde da última coleta;
- histórico de coletas carrega todos os eventos por cursor;
- comparação de revisões disponível na interface de configurações;
- página de usuários adaptada a telas pequenas e intermediárias.

### Security

- Componentes Symfony atualizados para 8.1.11, corrigindo os avisos publicados em 4 de novembro;
- dependências PHP e JavaScript atualizadas, incluindo Laravel, Inertia e React;
- imagens-base de PHP, Composer e Node atualizadas por digest;
- Actions de autenticação Docker e instalação do Cosign atualizadas;
- configuração do compilador React adaptada ao novo plugin do Vite.

- ESLint atualizado para 10, com plugins React e imports compatíveis;
- removida a cadeia de minimatch 3 das ferramentas de desenvolvimento;
- auditoria npm passa a incluir desenvolvimento e bloquear alertas moderados;
- testes de regressão verificam as regras essenciais da configuração de lint.

## [1.0.11] - 2026-11-04

### Security

- Ferramentas Go e Cosign recompiladas com Go 1.27.3;
- imagem do updater e pacotes Alpine atualizados;
- scans de imagens passam a bloquear vulnerabilidades altas e críticas com correção;
- dependências de análise JavaScript atualizadas e minimatch 10 substituído por 11.0.1.

## [1.0.10] - 2026-11-04

### Security

- Laravel Fortify atualizado para 1.41.0, com correções no fluxo de confirmação
  de 2FA e recuperação de senha;
- login personalizado passa a aplicar a proteção temporal também aos caminhos
  de credenciais inválidas e conta inativa;
- Symfony Mime atualizado para corrigir a CVE-2026-45070 e dependência de
  desenvolvimento Zod atualizada para resolver seu alerta de segurança.

### Changed

- cliente Laravel Passkeys atualizado para 0.4.0, mantendo o servidor em 0.2.1;
- adicionados testes de regressão para proteção temporal do login e repetição
  da ativação de 2FA pendente.

## [1.0.9] - 2026-10-22

### Security

- correção urgente das CVE-2026-109618 e CVE-2026-109619: imagem FrankenPHP
  atualizada para PHP 8.4.27 e imagem Composer atualizada, ambas fixadas por digest;
- build e CI rejeitam versões PHP anteriores às correções; os requisitos do
  Composer aceitam PHP 8.4.27+ e 8.5.12+ nas respectivas linhas;
- dependências PHP e JavaScript atualizadas dentro das versões compatíveis para
  resolver os alertas identificados pelas auditorias Composer e npm;
- comando de restauração valida argumentos e opções textuais com os tipos
  retornados pelo Laravel atualizado;
- dependência criptográfica do simulador de testes atualizada para corrigir a
  CVE-2026-56854; exceção do updater revisada e limitada a 2027-01-20;
- instalações existentes precisam reconstruir ou obter a imagem corrigida e
  recriar todos os serviços PHP; atualizar somente o código não corrige o runtime.

## [1.0.8] - 2026-07-26

### Added

- laboratório Docker isolado e reproduzível para validar integrações reais com
  LibreNMS e NetBox, com portas locais exclusivas, credenciais efêmeras fora
  do Git e imagens fixadas por digest;

### Fixed

- falhas de sincronização manual de inventário agora preservam somente o código
  estável `inventory_sync_failed` no estado e na auditoria, sem persistir ou
  enviar detalhes brutos da origem externa ao navegador.

## [1.0.7] - 2026-07-24

### Fixed

- indisponibilidade do serviço SSH durante a aprovação agora retorna uma
  orientação segura, mantém o equipamento pendente e registra a tentativa sem
  expor destino ou saída técnica, em vez de responder com erro 500;
- leitura do histórico Git compartilhado entre os contêineres passa a confiar
  somente no caminho configurado para o repositório, evitando que ownerships
  distintos ocultem versões e o conteúdo já coletado;
- sucesso do motor só conclui a coleta depois da confirmação do commit no Git;
  falhas de acesso ou persistência agora deixam a execução em falha com motivo
  seguro e retry, em vez de marcar o equipamento como saudável sem histórico;
- coletas manuais enfileiram o dispatcher antes do redirect e o hook
  `post_store` agenda reconciliação direcionada, reduzindo a espera pelo ciclo
  do scheduler sem depender de callbacks do worker HTTP persistente;
- lista de equipamentos diferencia os atalhos de configurações e coletas, e a
  tela de histórico informa explicitamente indisponibilidade sem aparentar uma
  primeira coleta vazia;
- rede do simulador E2E usa uma faixa dedicada configurável, evitando colisão
  com instalações locais do Compose já ativas;
- restaurações bloqueiam novas conexões nos bancos envolvidos antes de encerrar
  sessões e renomeá-los, eliminando a corrida com processos que tentem
  reconectar durante a troca;
- cartão global de atualização usa as cores próprias da sidebar para manter
  contraste WCAG AA quando uma nova versão está disponível.

### Security

- downloads e diffs de configuração usam `no-store`; falhas do Git retornam
  somente mensagem traduzida e código estável, sem comando, path ou saída do
  processo.

## [1.0.6] - 2026-07-23

### Added

- estado durável da operação de atualização, com tempo decorrido, último
  progresso, estimativa por etapa, detecção de stall, reconexão e resultado
  terminal persistente até o reconhecimento do proprietário;
- banner global exclusivo do proprietário para acompanhar a atualização fora
  da página administrativa e após reload, navegação ou reinício da aplicação;
- identificador UUID idempotente por pedido, impedindo duplicação da operação,
  da fila e do evento de auditoria em reenvios da mesma solicitação.

### Changed

- reautenticação da atualização manual passa por endpoint explícito e o pedido
  final é enviado uma única vez depois da confirmação da identidade;
- reconciliação de estados do updater passa a cada dez segundos, com loop
  contínuo do scheduler e pausa responsiva durante manutenção;
- workflow de release executa preflight antes de qualquer publicação, exige
  tag anotada no commit atual da `main` e rejeita release ou tags imutáveis de
  imagem já existentes;
- imagem derivada do Oxidized passa para a revisão imutável
  `netkeep-oxidized:0.37.0-r3`.

### Security

- senha confirmada nunca integra o payload final da atualização e a janela de
  reautenticação de cinco minutos também é aplicada no backend;
- buckets independentes limitam reautenticação, criação e consulta de estado
  sem permitir que o polling bloqueie o reconhecimento terminal;
- endpoint de estado é exclusivo do proprietário, responde `no-store` e
  expõe apenas códigos de falha estáveis e mensagens traduzidas.

### Fixed

- confirmação de senha não perde mais o `POST /updates/run` ao retornar para a
  página, evitando a falsa impressão de que a atualização foi iniciada;
- progresso e sucesso deixam de desaparecer após navegação ou reinício, e o
  resultado terminal só é ocultado por ação explícita e auditada;
- falhas conhecidas agora exibem categorias seguras, referência estável e
  orientação de recuperação sem revelar detalhes internos;
- contraste do texto auxiliar da reautenticação atende ao mínimo WCAG 2 AA;
- jornada E2E reinicia o app após a ativação inicial do TLS, confirma o
  endpoint HTTPS e repete somente falhas transitórias do handshake antes de
  manter a navegação autenticada estritamente validada;
- preflight valida a tag anotada e seu commit pela referência remota, sem
  depender da referência local convertida pelo checkout do runner;
- jobs que publicam imagens agora dependem do preflight, evitando nova
  publicação quando tag, commit, Compose, documentação ou registries divergem.

## [1.0.5] - 2026-07-23

### Withdrawn

- a tag anotada aponta para o commit correto da `main`, mas o checkout do
  runner substituiu a referência local pelo commit antes da validação;
- o preflight bloqueou a execução antes de autenticar nos registries, construir
  imagens ou criar GitHub Release e assets;
- a tag foi preservada para manter a rastreabilidade. A v1.0.5 não é um destino
  de instalação ou atualização; a correção segue na v1.0.6.

## [1.0.4] - 2026-07-23

### Withdrawn

- a tag foi publicada antes do merge da implementação e aponta para o mesmo
  commit da v1.0.3;
- o workflow publicou imagens parcialmente, mas falhou antes de criar Compose,
  manifesto, bundle Sigstore ou GitHub Release;
- a revisão `netkeep-oxidized:0.37.0-r2` foi republicada e não deve mais ser
  tratada como referência imutável;
- a tag foi preservada para manter a rastreabilidade. A v1.0.4 não é um destino
  de instalação ou atualização; a correção segue na v1.0.6.

## [1.0.3] - 2026-07-22

### Added

- aba **Coletas** por equipamento com paginação, filtros, origem, solicitante,
  tentativas, duração, relação de retry e timeline segura acompanhada por SSE;
- eventos idempotentes do ciclo de coleta e reporter mínimo em Go para os hooks
  oficiais `node_success`, `node_fail` e `post_store` do Oxidized;
- diagnóstico manual no sandbox isolado, exclusivo de proprietário e
  administrador, com reautenticação, confirmação textual e trava compartilhada
  com testes de modelos;
- trace bruto do diagnóstico transmitido em stream, limitado a 5 MiB,
  criptografado com chave derivada da `APP_KEY` e disponível para visualização
  ou download auditados sem cache;
- retenção automática de 24 horas para traces e 30 dias para execuções e
  eventos terminais, sem alterar Git, backups ou auditoria.

### Changed

- scanner Trivy agora bloqueia configurações altas e críticas não justificadas
  e limita a exceção root-equivalente do updater ao arquivo, motivo e prazo de
  revisão definidos;
- simulador SSH E2E substituído por implementação mínima não-root em porta alta,
  sem pacotes de sistema instalados em runtime;
- toolchain Go atualizado para 1.26.5 e `golang.org/x/crypto` para 0.54.0,
  removendo vulnerabilidades corrigidas no servidor SSH de teste;
- bases FrankenPHP e Docker CLI atualizadas para revisões oficiais corrigidas,
  e o plugin Buildx não utilizado removido do updater.
- repositório Git do sandbox passa a ser efêmero em `tmpfs`; o volume legado
  `sandbox_git` permanece apenas declarado para não remover dados durante uma
  atualização e não recebe novas configurações diagnósticas.

### Security

- detalhes técnicos e referências do motor são serializados apenas para
  proprietário e administrador; operador e leitor recebem a timeline segura em
  JSON e SSE sem campos técnicos;
- falhas de produção nunca ativam captura bruta automática: o motivo é
  sanitizado e o diagnóstico isolado precisa ser iniciado explicitamente;
- reporter interno exige token, `Host: app`, payload limitado, UUID validado e
  rejeita replay entre equipamentos, traversal e symlinks sem registrar
  credenciais ou conteúdo bruto.

### Fixed

- healthcheck do PostgreSQL descarta a saída do `pg_isready`, impedindo que um
  pipe encerrado pelo runtime force recovery do banco sob pressão de I/O;
- workflow de release atualizado para o instalador Cosign compatível com os
  bundles Sigstore publicados pelo Cosign 3.x, preservando a verificação do
  binário, das imagens e do manifesto de atualização;
- restauração E2E alinhada ao fluxo de manutenção que drena filas antes da
  troca de dados, com encerramento gracioso do scheduler e reinicialização dos
  serviços em ordem de dependência após a finalização do modo de manutenção;
- backup diário não é mais disparado pelo scheduler quando nenhum destino
  local/S3 está ativo;
- recarga da configuração TLS passa pela API administrativa do Caddy,
  preservando conexões e pré-emitindo o certificado interno por IP durante a
  ativação da URL canônica;
- autorização TLS por IP passa a ocorrer no próprio Caddy após o setup,
  eliminando a dependência circular de um worker PHP no handshake;
- healthchecks nativos adicionados às imagens NetKeep, NetKeep-Oxidized e
  NetKeep-Updater, com o agente validando a atualidade do heartbeat persistido;
- alertas Trivy de root no simulador, instalação de pacotes sem versão e
  ausência de healthcheck removidos sem reduzir o isolamento da produção.

## [1.0.2] - 2026-07-21

### Added

- descoberta horária de releases oficiais com ETag, preservação do último
  resultado, verificação manual assíncrona e notificação única por versão;
- card e indicador de atualização exclusivos do proprietário, estados
  operacionais, confirmação e stepper com reconexão após reinício;
- agente multi-arquitetura `netkeep-updater`, sem rede ou API, com validação
  offline de manifesto e Compose assinados por bundle Sigstore;
- snapshots locais criptografados obrigatórios, cópia adicional opcional,
  retenção dos três mais recentes e preservação indefinida após falha;
- política automática opt-in para patch e minor, com dias, janela no fuso da
  empresa, reautenticação e aceite explícito do risco do socket Docker.

### Changed

- WUD, profile, labels e integração HTTP removidos; somente o updater recebe o
  socket Docker e a comunicação com Laravel usa arquivos atômicos;
- workflow de release publica e assina a terceira imagem, fixa três digests e
  anexa Compose, manifesto e bundle Sigstore à release;
- atualização manual permanece disponível independentemente da política
  automática e sempre valida imagens antes da indisponibilidade.

### Security

- agente restringe origem, identidade do workflow, versão, upgrade, imagens,
  socket, symlinks, paths, replay e downgrades antes de aplicar a stack;
- rollback automático do Compose ocorre somente quando a release assinada o
  declara seguro; as demais falhas exigem recuperação com snapshot preservado.

## [1.0.1] - 2026-07-21

### Added

- favicon oficial com o escudo e os nós do NetKeep em SVG, ICO
  multirresolução e Apple Touch Icon, além de geração reproduzível pelo
  Playwright;
- regressões E2E para comandos Artisan após limpeza do cache de configuração e
  para falhas do scheduler durante a inicialização.

### Changed

- worker de filas duradouro com reinicialização controlada a cada cinco
  minutos e encerramento gracioso ao detectar manutenção, reduzindo o consumo
  ocioso sem comprometer restaurações;
- worker e scheduler aguardam o health check do Oxidized antes de iniciar;
- workflow de release substitui a versão SemVer atual por digest sem depender
  de um número de versão fixo.

### Fixed

- comandos Artisan executados com `docker compose exec app` carregam os
  segredos de runtime do volume somente leitura mesmo quando o cache de
  configuração foi removido;
- corrida no primeiro ciclo do scheduler que podia registrar falha ao consultar
  o Oxidized ainda em inicialização;
- favicons padrão do Laravel substituídos pela identidade visual do NetKeep.

## [1.0.0] - 2026-07-20

### Added

- autoria pública padronizada como Lucas Quaresma;
- interface, autenticação, configuração inicial, validações, mensagens,
  e-mails e alertas em Inglês, Português do Brasil e Espanhol
  latino-americano;
- preferência de idioma por usuário, cookie explícito e padrão da empresa,
  com Inglês como fallback;
- CSV com cabeçalhos localizados e importação cruzada entre os três idiomas;
- auditoria com descrições traduzidas e códigos técnicos preservados;
- verificação automática de paridade e interpolação dos catálogos;
- identificação visual do GitHub no acesso ao código-fonte e rodapé traduzido
  com licença, autoria, perfil do criador e acesso ao GitHub Sponsors;
- limites explícitos no cadastro inicial, remoção de espaços durante a
  digitação do e-mail e limite de 128 caracteres para novas senhas;
- remoção do acesso redundante ao login na tela exclusiva de criação do
  primeiro proprietário;
- remoção do convite para registro na tela de login após a criação do primeiro
  proprietário;
- limites explícitos no login, remoção de espaços durante a digitação do e-mail
  e validação equivalente das credenciais no backend;
- formulário contextual para canais Webhook, Telegram e SMTP, seleção de
  eventos e cartões com estado, último teste e ativação ou pausa auditada;
- áreas administrativas separadas para Integrações, Notificações e Proteção
  de dados, com resumo do estado dos canais e contratos sem segredos;
- resumo e cartões operacionais dos destinos de proteção, com última execução,
  falhas, ativação e pausa auditadas sem exposição de erros ou credenciais;
- README público em inglês com instalação, uso, segurança e suporte, além da
  identidade visual oficial do NetKeep servida pelo próprio repositório;
- modo seguro padrão com Telnet, Ruby arbitrário, drivers não revisados, login
  HTTP/IP e WUD desativados e concentrados em Recursos perigosos;
- fila persistente controlada pelo NetKeep, identidade técnica por UUID,
  deduplicação, locks, cooldown manual, retries em 1/5/15 minutos, jitter e
  limites globais e por site;
- aprovação administrativa de destino, DNS, porta, transporte, credencial,
  driver e fingerprint SSH antes da primeira coleta;
- invalidação automática da aprovação após troca de credencial ou publicação
  de modelo, com nova avaliação dos recursos perigosos na fila, no despacho e
  na fonte interna do Oxidized;
- alertas de risco para intervalo, timeout e concorrência, modal de coleta
  manual e estimativa de capacidade do ciclo;
- modelos guiados limitados a comandos revisados e testes em motor sandbox
  isolado;
- URL HTTPS canônica, hosts confiáveis, token local de posse, sessões e
  passkeys endurecidos e invariantes de proprietário;
- proteção SSRF fail-closed aplicada às integrações e destinos de saída;
- aplicação PostgreSQL sem privilégios administrativos e segredos de recovery
  em volume separado;
- atualização idempotente de instalações legadas, com conversão do usuário
  bootstrap do PostgreSQL em uma conta sem login e correção automática da
  porta interna e dos limites seguros do Oxidized;
- backup portátil v2 integralmente criptografado, preparação em banco
  temporário, restore por CLI ou upload e rollback automático;
- token de posse persistente em volume dedicado, sem regeneração após consumo
  e invalidado também ao finalizar restaurações por CLI;
- restauração validada em instalação vazia, com reparo e saneamento do
  repositório Git restaurado, rotação dos tokens internos e preservação das
  chaves portáteis;
- HTTPS canônico por IP com certificado interno e HTTP/1.1 fixado para evitar
  instabilidade observada no runtime HTTP/2 do FrankenPHP;
- contêineres não root, filesystem somente leitura, capabilities removidas,
  limites de recursos e redes separadas para acesso a equipamentos;
- imagens-base por digest, Actions por SHA e release assinada com SBOM e
  provenance para NetKeep e NetKeep-Oxidized;
- Playwright e Axe com Chromium em pull requests e matriz noturna para
  Chromium, Firefox, WebKit, desktop e mobile;
- jornada isolada de instalação, setup, credencial, equipamento SSH simulado,
  coleta Oxidized, Git, S3Mock e restauração portátil completa;
- integração compatível com a API JSON do Oxidized 0.37.0, repositório Git
  único por diretórios de grupo, fingerprints SSH normalizados e `known_hosts`
  persistente no caminho usado pelo Net::SSH;
- inicialização e reinicialização idempotentes do Git, inclusive após
  restauração de volumes pertencentes ao usuário não root do Oxidized;
- validações reais de Webhook e Telegram com WireMock, SMTP com Mailpit e smoke
  test opcional em Cloudflare R2;
- scanner de segredos bloqueante, mantendo relatórios de vulnerabilidades sem
  bloquear automaticamente a release;
- implementação inicial do painel NetKeep;
- inventário, credenciais, histórico Git, modelos e integrações;
- instalação autocontida com PostgreSQL, FrankenPHP e Oxidized 0.37.0;
- backup completo criptografado, restauração e atualização controlada;
- documentação, auditoria, segurança e automação de release;
- imagens multi-arquitetura espelhadas no Docker Hub e GHCR;
- ambiente local isolado, metadados de autoria e proteção contra segredos.

### Fixed

- geração dos assets Vite antes das suítes PHP em SQLite e PostgreSQL no CI;
- resolução DNS de serviços Compose opcionais sem HTTP 500, preservando a
  rejeição fail-closed de destinos sem resolução e o bloqueio de endereços
  internos;
- preservação dos relatórios SARIF do Trivy como artefato e publicação
  best-effort no Code Scanning quando o recurso estiver habilitado no GitHub;
- ambiente PostgreSQL do CI alinhado ao arquivo de teste e asserções de
  mensagens independentes do idioma configurado.

[Unreleased]: https://github.com/lrqnet/NetKeep/compare/v1.0.8...HEAD
[1.0.8]: https://github.com/lrqnet/NetKeep/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/lrqnet/NetKeep/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/lrqnet/NetKeep/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/lrqnet/NetKeep/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/lrqnet/NetKeep/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/lrqnet/NetKeep/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/lrqnet/NetKeep/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/lrqnet/NetKeep/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/lrqnet/NetKeep/releases/tag/v1.0.0
