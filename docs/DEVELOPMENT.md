# Desenvolvimento e testes locais

## Backend TypeScript

O backend NestJS em `server/` está em migração. Para compilar e executar seus
testes sem PHP:

```bash
npm ci
npm run types:server
npm run test:server
npm run build
npm run db:migrate
npm run start:server
```

Antes de iniciar, configure as variáveis PostgreSQL descritas abaixo e `APP_KEY`
ou `NETKEEP_APP_KEY_PATH` (padrão `/run/netkeep-secrets/app_key`). Preserve a chave
existente ao usar dados anteriores. `APP_PREVIOUS_KEYS` aceita as chaves antigas
separadas por vírgula para leitura de credenciais e verificação de sessões.
Nunca coloque esses valores no Git. O backend não carrega `.env` implicitamente;
forneça as variáveis pelo processo ou pelo gerenciador de segredos.

O processo escuta em `127.0.0.1:3000`; `HOST` e `PORT` controlam o endereço e
a porta. `/up` verifica apenas a disponibilidade do processo HTTP. As páginas
`/` e `/login` já usam os componentes React existentes. Login por senha,
logout, confirmação de senha, desafio TOTP/código de recuperação e seleção de
idioma já são atendidos pelo NestJS. As páginas `/settings/profile` e
`/settings/appearance` também estão portadas: exigem autenticação e instalação
concluída. A edição de perfil aceita somente o nome, preservando e-mail, papel
e demais campos; o aviso de sucesso usa o flash do Inertia e aparece uma vez.

O endpoint `PUT /settings/password` exige a senha atual e aplica a política de
senha e o limite de seis tentativas por minuto. A atualização, revogação das
outras sessões e auditoria são transacionais; a sessão atual permanece válida.
A verificação sob bloqueio impede que uma alteração concorrente sobrescreva
credenciais mais recentes. A tela `/settings/security` usa o componente React existente e exige confirmação
de senha recente antes de exibir as configurações.

As rotas de gestão de 2FA em `/user/two-factor-authentication`,
`/user/confirmed-two-factor-authentication`, `/user/two-factor-secret-key` e
`/user/two-factor-recovery-codes` já usam o NestJS. Exigem confirmação de senha
recente; mutações têm CSRF, limite de tentativas, transação, revogação das outras
sessões e auditoria sem segredos. Segredos e códigos ficam cifrados no formato
compatível com instalações anteriores. Respostas sensíveis usam `no-store`.
O endpoint `/user/two-factor-qr-code` gera localmente SVG de 192 pixels com
cores compatíveis e URL otpauth contendo emissor, e-mail, algoritmo SHA-1, seis
dígitos e período de 30 segundos. O segredo não é enviado a serviços externos.
A página de segurança lista apenas metadados das passkeys do próprio usuário,
sem publicar IDs de credencial nem chaves. A limpeza de configuração de 2FA
abandonada preserva as transições de sessão anteriores. A exclusão de passkeys
já funciona em `DELETE /user/passkeys/:id`, com
confirmação de senha, verificação de propriedade e auditoria transacional. Rotas
de passkeys exigem HTTPS no host canônico, inclusive quando a exceção de login
HTTP/IP estiver habilitada. O domínio cadastrado continua sendo usado quando
`canonical_url` estiver vazio. Login e confirmação com passkeys existentes
já usam `/passkeys/login/options`, `/passkeys/login`, `/passkeys/confirm/options`
e `/passkeys/confirm`. O cadastro usa GET /user/passkeys/options e POST /user/passkeys, com confirmação de senha, HTTPS canônico e CSRF. O identificador estável do usuário usa HMAC-SHA256 de users|id com PASSKEYS_USER_HANDLE_SECRET, ou APP_KEY quando ausente; mantenha esse segredo estável ao migrar. Desafios são consumidos antes da validação e o cadastro e sua auditoria são atômicos.

A camada `WebAuthnService` verifica assinaturas ES256 e RS256 usando os campos
JSON das credenciais existentes, incluindo chave COSE, contador e user handle.
Ela exige verificação do usuário pelo autenticador, valida desafio/origem/RP,
recusa contadores reutilizados e mantém erros sem detalhes sensíveis. Os desafios
são persistidos em `passkey_challenges`, vinculados ao hash da sessão e à finalidade
(login, cadastro ou confirmação), com origem/RP, identidade autenticada quando
aplicável, validade de cinco minutos e consumo atômico de uso único. Nova emissão
substitui o desafio anterior da mesma sessão/finalidade.

No login e na confirmação, o desafio é consumido definitivamente antes da
verificação. Usuário e credencial são bloqueados em ordem consistente; contador,
último uso e auditoria são gravados em uma transação. Conta inativa, mudança da
origem canônica ou da versão de autenticação da confirmação são rejeitadas.
Uma falha na auditoria desfaz a atualização da credencial, mas não restaura o
desafio. Login rotaciona a sessão; confirmação atualiza a janela de reautenticação.
As rotas mantêm o contrato JSON do frontend, CSRF, no-store e limite de dez
requisições por minuto por sessão/IP. Desafios expirados são removidos quando
consumidos; a limpeza periódica dos não consumidos ainda será integrada ao scheduler.

O cadastro inicial em `/register` exige o token local configurado por
`NETKEEP_INSTALLATION_CLAIM_PATH` (padrão
`/run/netkeep-claim/installation_claim_token`). Os formatos de token existentes
são reconhecidos. A criação do primeiro proprietário usa transação e bloqueio
na tabela de usuários; após a criação, o token é invalidado e o cadastro fecha.
O proprietário recebe e-mail verificado e sessão autenticada, como no fluxo
anterior. Se a invalidação do arquivo falhar após o commit, o proprietário já
existe: corrija a permissão do arquivo, invalide-o e entre com a conta criada.

Em produção (`APP_ENV=production` ou `NODE_ENV=production`), a senha exige 12
caracteres, maiúsculas, minúsculas, número e símbolo, com limite de 128 caracteres.
A consulta de senhas comprometidas mantém o protocolo anterior: envia apenas
cinco caracteres do SHA-1 para `api.pwnedpasswords.com`, com padding e timeout de
30 segundos. A indisponibilidade dessa consulta não bloqueia o cadastro, conforme
o comportamento anterior; nenhuma senha ou hash completo é enviado. Fora de
produção, o mínimo permanece em oito caracteres.

O backend NestJS atende criação, edição e exclusão de credenciais pelas rotas
POST /credentials, PUT/PATCH /credentials/:id e DELETE /credentials/:id,
com autenticação, setup concluído, papel administrativo, CSRF e auditoria transacional. A exclusão recusa perfis vinculados a
equipamentos não excluídos. A geração de `known_hosts` seleciona apenas equipamentos
SSH ativos e aprovados, inclui os endereços aprovados e substitui o arquivo
atomicamente, com permissão `0640`. Após o commit, as rotas sincronizam a chave, regeneram known_hosts e recarregam
o coletor. Mutações e sincronização compartilham um advisory lock PostgreSQL;
a sincronização relê o estado atual, inclusive para perfis já excluídos.
O materializador aceita chaves privadas Ed25519, ECDSA e RSA, incluindo arquivos
OpenSSH cifrados, e processa a senha em memória em um worker com limite de 15
segundos. Os arquivos usam permissão `0600`, substituição atômica e tentativa de
atribuição ao UID/GID 30000. Em ambientes sem permissão para alterar o
proprietário, mantém o usuário atual, como no serviço anterior. Erros de chave
ou senha preservam o arquivo existente e retornam uma mensagem sem segredos.
A recarga usa o endereço configurado do Oxidized, respeita o timeout e recusa
redirecionamentos; indisponibilidade resulta em falha explícita para o chamador.

A migração permanece incompleta: setup, demais domínios e rotinas ainda precisam ser portados; SMTP ainda exige validação ponta a ponta. O redirect após
login e cadastro aponta para `/dashboard`, já atendido pelo NestJS após a conclusão do setup.
Não substitua o serviço de produção nesta etapa.

As sessões novas usam `web_sessions`, com identificadores armazenados por hash,
CSRF vinculado à sessão e cookies HttpOnly/SameSite. A migração exige novo login:
sessões PHP serializadas não são reutilizadas. Senhas bcrypt/Argon2 e segredos
2FA existentes permanecem válidos. Contas inativas e mudanças de senha ou 2FA
invalidam sessões autenticadas. Códigos TOTP não podem ser reutilizados e códigos
de recuperação são substituídos após uso sob lock transacional.

`SESSION_LIFETIME` define o período de inatividade em minutos (padrão 120).
`TRUSTED_PROXIES` define endereços ou redes confiáveis separados por vírgula
(padrão `loopback`); configure somente o proxy que realmente encaminha as
requisições. Sem URL canônica, o bootstrap segue o protocolo recebido; com URL
canônica, autenticação exige HTTPS. A exceção HTTP/IP continua opt-in, com cookie
separado, cinco minutos de inatividade e sem sessão persistente. A opção
“lembrar de mim” mantém o prazo anterior de 400 dias no acesso normal.
`AUTH_PASSWORD_TIMEOUT` mantém a confirmação padrão em 900 segundos; consultas
de status podem solicitar uma janela menor, como 300 segundos para ações críticas.

A suíte inclui fixtures fictícias de hashes PHP, compatibilidade AES-256-CBC,
CSRF, rotação/revogação de sessões, 2FA, rate limits persistentes e auditoria sem
credenciais. As telas preservam os componentes e estilos; a equivalência visual
do login foi comparada em Chromium durante a migração.

O build do frontend usa Vite diretamente, sem os plugins Laravel ou Wayfinder.
As rotas TypeScript existentes estão versionadas e os componentes React são
preservados. `npm run build` gera o manifesto em `public/build/manifest.json`.
O servidor Vite já não publica o arquivo `public/hot` do Laravel; para validar
as telas no backend anterior durante a migração, utilize os assets compilados.
Se houver um `public/hot` antigo, remova-o antes dessa validação.

## Migrações PostgreSQL em TypeScript

`npm run db:migrate` executa as 13 migrações históricas, a migração de desafios
WebAuthn e a migração das tabelas
de autenticação (`web_sessions`, `auth_rate_limits`, `auth_totp_uses`) sem PHP.
Configure `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME` e `DB_PASSWORD`
ou `DB_PASSWORD_FILE`. O arquivo de senha tem precedência; uma falha de leitura
interrompe o comando. `DB_POOL_SIZE` aceita de 1 a 100 conexões, com padrão 10.
`DB_SSLMODE` aceita `disable` para a rede isolada do Compose ou `verify-full`
para TLS com validação do certificado e do hostname. Modos sem verificação
não são aceitos.

O comando usa transação e lock PostgreSQL, registra checksums em
`netkeep_migrations` e reconhece as entradas da tabela `migrations` existente.
Migrações já aplicadas não são repetidas. Versões desconhecidas ou checksums
alterados interrompem a operação. Não execute a migração em produção antes da
validação completa da substituição do backend e de um backup restaurável.

Os testes de banco exigem `NETKEEP_TEST_DATABASE_URL`, apontando para um banco
exclusivo cujo nome termine em `_test`. Cada teste cria e remove somente seu
schema temporário. Sem essa variável, os testes de integração são marcados como
ignorados; os demais testes continuam executando. Exemplo com dados fictícios:

```bash
NETKEEP_TEST_DATABASE_URL='postgresql://example:fictional-password@127.0.0.1:5432/netkeep_test' npm run test:server
```

A suíte compara todas as colunas com a referência do backend anterior, verifica
adoção do histórico sem perda de dados, concorrência, rollback, integridade dos
checksums, unicidade de proprietário/e-mail e desativação segura de atualizações
automáticas antigas. O job `backend-postgres` executa essa suíte sem PHP.

## Teste completo com Docker

Esse é o caminho mais próximo de uma instalação real. Use um nome de projeto
exclusivo para não compartilhar volumes com outra instalação.

```bash
docker build \
  --target production \
  --build-arg NETKEEP_VERSION=local \
  --tag netkeep:local \
  .

export COMPOSE_PROJECT_NAME=netkeep-local
export NETKEEP_IMAGE=netkeep:local
export NETKEEP_BIND_IP=127.0.0.1
export NETKEEP_HTTP_PORT=8080
export NETKEEP_HTTPS_PORT=8443

docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:8080/up
```

Abra `http://127.0.0.1:8080`, crie o primeiro proprietário e conclua o
assistente. PostgreSQL e Oxidized não publicam portas no host.

O primeiro build pode levar alguns minutos porque instala e compila as
extensões do PHP. As execuções seguintes reutilizam o cache do Docker e são
consideravelmente mais rápidas, desde que a base e as dependências não tenham
mudado. A saída HTML de `/up` confirma que o Laravel está saudável; a interface
fica na raiz `/`.

Se as portas padrão já estiverem ocupadas, escolha outras antes de subir:

```bash
export NETKEEP_HTTP_PORT=18080
export NETKEEP_HTTPS_PORT=18443
docker compose up -d --wait
```

Para acompanhar a aplicação:

```bash
docker compose logs --follow app worker scheduler oxidized
```

Para reiniciar e confirmar persistência:

```bash
docker compose restart
docker compose up -d --wait
curl -fsS http://127.0.0.1:8080/up
```

Ao terminar:

```bash
docker compose down
```

Use `docker compose down --volumes` somente para apagar integralmente os dados
desse ambiente local.

## Laboratório de integrações

Para validar LibreNMS e NetBox reais sem compartilhar recursos com a instalação
local, siga o [guia do laboratório de inventário](INVENTORY_LAB.md).

## Testes PHP isolados

```bash
docker build --target test --tag netkeep:test .
docker run --rm --entrypoint composer netkeep:test test
```

Esse comando executa Pint, PHPStan e PHPUnit. A suíte inclui autenticação,
papéis, inventário, fonte HTTP do Oxidized, histórico Git, modelos, alertas,
integrações, backup e catálogo com 5.000 equipamentos.

O reporter e o controller do sandbox possuem suítes Go independentes:

```bash
docker run --rm -v "$PWD:/src" -w /src/oxidized-reporter \
  golang:1.26.5-alpine@sha256:0178a641fbb4858c5f1b48e34bdaabe0350a330a1b1149aabd498d0699ff5fb2 \
  sh -c 'test -z "$(gofmt -l .)" && go test ./...'

docker run --rm -v "$PWD:/src" -w /src/sandbox-controller \
  golang:1.26.5-alpine@sha256:0178a641fbb4858c5f1b48e34bdaabe0350a330a1b1149aabd498d0699ff5fb2 \
  sh -c 'test -z "$(gofmt -l .)" && go test ./...'
```

As suítes cobrem token e `Host`, replay durante retry, limites, truncamento,
traversal, symlinks, remoção do plaintext quando a aplicação está indisponível
e reinício autenticado do processo Oxidized filho.

## Jornada E2E completa

O ambiente E2E é separado da instalação local e usa o projeto Compose
`netkeep-e2e`. Ele adiciona somente durante os testes:

- S3Mock para upload, download, checksum, criptografia e restauração;
- WireMock para payloads, assinatura HMAC, retries e Telegram;
- Mailpit para entrega SMTP e inspeção das mensagens;
- um equipamento Cisco IOS simulado por SSH para aprovação, coleta e commit
  Git reais.

Esses serviços estão exclusivamente em `compose.e2e.yaml`. Eles não fazem
parte do `compose.yaml` distribuído nas releases e não são instalados nos
servidores dos usuários. Se a faixa privada padrão do simulador conflitar com
outra rede Docker local, defina `NETKEEP_E2E_DEVICE_SUBNET` e
`NETKEEP_E2E_DEVICE_IP` com uma subnet e um endereço livres antes de executar o
script.

Instale o Chromium do Playwright e execute a jornada usada em pull requests:

```bash
npm ci
npx playwright install chromium
./scripts/e2e-test.sh chromium
```

O teste parte de volumes vazios e percorre:

1. seleção de idioma, criação do proprietário e setup;
2. confirmação de senha, credencial e equipamento;
3. fingerprint SSH, aprovação e coleta pelo Oxidized;
4. commit da configuração no repositório Git;
5. confirmação de que aplicação e Oxidized, com UIDs distintos, leem o mesmo
   commit sem confiança Git global;
6. Webhook, Telegram e SMTP contra os simuladores;
7. backup v2 criptografado, upload e download no S3Mock;
8. `prepare`, `apply` e `finalize` pelo contêiner de recuperação;
9. prova no PostgreSQL e no Git de que o estado anterior foi restaurado.

O ambiente permanece disponível ao final em
`https://127.0.0.1:18444`. Os serviços de inspeção usam apenas loopback:

| Serviço  | Endereço local            |
| -------- | ------------------------- |
| NetKeep  | `https://127.0.0.1:18444` |
| Mailpit  | `http://127.0.0.1:18025`  |
| WireMock | `http://127.0.0.1:18082`  |
| S3Mock   | `http://127.0.0.1:19090`  |

Para executar Chromium, Firefox, WebKit e os perfis móveis:

```bash
npx playwright install chromium firefox webkit
./scripts/e2e-test.sh all
```

Relatórios, traces, vídeos e screenshots ficam em `playwright-report` e
`test-results`. Para remover somente esse ambiente:

```bash
docker compose \
  -p netkeep-e2e \
  -f compose.yaml \
  -f compose.dev.yaml \
  -f compose.e2e.yaml \
  down --volumes --remove-orphans
```

### Cloudflare R2 opcional

A execução noturna sempre usa S3Mock. Um smoke test adicional contra um bucket
R2 real é habilitado somente quando estes secrets existem no GitHub:

- `NETKEEP_R2_ENDPOINT`;
- `NETKEEP_R2_BUCKET`;
- `NETKEEP_R2_ACCESS_KEY`;
- `NETKEEP_R2_SECRET_KEY`.

Use um bucket exclusivo para testes e credenciais limitadas a listar, gravar,
ler e excluir objetos nesse bucket. O teste usa um prefixo `netkeep-e2e`,
confere o conteúdo e remove o objeto em `finally`. Na ausência dos secrets ele
é ignorado, sem enfraquecer a jornada obrigatória com S3Mock.

## Frontend

Com Node.js 22:

```bash
npm ci
npm run format:check
npm run lint:check
npm run translations:check
npm run types:check
npm run build
```

O favicon usa o mesmo escudo com nós da interface. Depois de alterar
`public/favicon.svg`, gere o ICO multirresolução e o Apple Touch Icon com o
Chromium fornecido pelo Playwright:

```bash
npx playwright install chromium
npm run assets:favicons
```

## Desenvolvimento nativo

Requer PHP 8.4, Composer 2, Node.js 22 e PostgreSQL.

```bash
cp .env.example .env
composer install
npm ci
php artisan key:generate
php artisan migrate
npm run dev
php artisan serve
```

Esse modo não inicializa automaticamente o Oxidized. Para validar a integração
completa, prefira a pilha Docker.

## Verificações antes de enviar mudanças

```bash
composer validate --strict --no-check-publish
composer ci:check
docker compose config --quiet
docker build --target production --build-arg NETKEEP_VERSION=local .
```

Revise também todos os arquivos novos e confirme que `.env`, chaves privadas,
dumps, backups e configurações reais de equipamentos não estão versionados.

O serviço interno de recuperação de senha em TypeScript usa a tabela existente
`password_reset_tokens`, com hashes compatíveis com o backend anterior, validade
de 60 minutos e intervalo de 60 segundos entre emissões. A troca consome o token,
atualiza a senha e revoga sessões em uma transação com auditoria. GET /reset-password/:token e POST /reset-password usam o formulário existente,
validam a política de senha, confirmação e CSRF, limitam tentativas e retornam ao
login com mensagem de sucesso consumida uma única vez. A página do token usa
Referrer-Policy: no-referrer. GET e POST /forgot-password atendem o formulário existente e enviam o link por
SMTP usando a origem HTTPS canônica da organização. O transporte Node exige
MAIL_MAILER=smtp, MAIL_HOST e MAIL_FROM_ADDRESS; aceita MAIL_PORT (587 por padrão),
MAIL_SCHEME=smtp (STARTTLS obrigatório) ou smtps (TLS direto, porta padrão 465),
MAIL_USERNAME, MAIL_PASSWORD, MAIL_FROM_NAME e MAIL_EHLO_DOMAIN. Certificados
devem ser válidos. MAIL_URL e mailers log/sendmail/provedores não são aceitos
nessa implementação; configure SMTP antes de habilitar o backend Node.
Falhas retornam 503 sem expor detalhes do transporte. Tokens e mensagens não
são registrados. Testes usam transporte simulado; validação SMTP ponta a ponta
ainda está pendente.

O dashboard NestJS usa os componentes existentes, contadores PostgreSQL e consulta
somente leitura a /nodes.json do Oxidized. OXIDIZED_URL e
OXIDIZED_HTTP_TIMEOUT configuram essa consulta; falhas não expõem detalhes de
conexão. Dispositivos excluídos logicamente e campos sensíveis não são enviados
na resposta da página.

GET /catalog já é atendido pelo NestJS, com locais, grupos, tags, fabricantes e
modelos ordenados por nome. A rota exige login, setup concluído e papel owner
ou administrator. Usa a página existente. DELETE /catalog/:kind/:id valida o tipo e o identificador,
revalida a autorização sob bloqueio do usuário e remove o item com auditoria
na mesma transação. Equipamentos e históricos são preservados pelas relações
do banco. POST /catalog cria os cinco tipos com validação, autorização revalidada,
proteção contra duplicidade e auditoria na mesma transação. Campos desconhecidos
são ignorados. URLs de fabricante aceitam HTTP/HTTPS e até 1.000 caracteres. A migração
2026_10_21_000200_expand_manufacturer_website amplia a coluna histórica de 255
para 1.000 caracteres sem truncar valores existentes. Execute npm run db:migrate
antes de iniciar o novo backend. Não reduza a coluna durante rollback caso
existam valores acima de 255 caracteres.

GET /audit já usa o NestJS e o componente existente, com 50 eventos por página,
filtro action e ordenação decrescente por data/id. Exige login, setup concluído
e papel owner/administrator. Links de paginação permanecem locais e preservam
o filtro. Parâmetros inválidos retornam 422; a resposta não permite cache.

GET /users usa o NestJS e a página existente. Exige login, setup concluído e
papel owner/administrator; retorna apenas os campos administrativos necessários,
sem senha, segredos de 2FA, códigos de recuperação ou remember_token. Papéis são
traduzidos para o idioma da sessão. POST /users cria convites com nome, e-mail normalizado, papel e idioma, sem
permitir criação de proprietário. Conta e auditoria são persistidas juntas; o
link de definição de senha é enviado após o commit. Falha no envio mantém a
conta e mostra aviso para configurar SMTP e usar a recuperação de senha.
POST /users/:id/transfer-ownership exige proprietário autenticado, confirmação
recente de senha e CSRF. A transação bloqueia os usuários em ordem de id,
revalida o proprietário e o destino ativo, transfere os papéis, desativa
dangerous_features e registra a auditoria. Falhas revertem o conjunto.
PUT/PATCH /users/:id atualizam usuários com confirmação recente de senha,
CSRF, validação e revalidação transacional da autorização. Mudança de e-mail
tenta notificar os endereços anterior e novo; falhas de entrega não revertem
a alteração e não são expostas em logs.

O serviço transacional de edição administrativa já revalida ator/destino sob
bloqueio, preserva as restrições de propriedade e revoga sessões de contas
desativadas. Auditoria e alterações são atômicas. A rota de atualização, a confirmação de senha e as notificações de mudança
de e-mail já estão integradas ao formulário existente. O transporte SMTP é
compartilhado com a recuperação de senha; sua validação ponta a ponta continua
pendente.

GET /credentials já usa o NestJS, com login, setup e papel owner/administrator.
A listagem preserva a página existente e retorna nome, usuário, notas, contagem
de equipamentos não excluídos e indicadores de segredos presentes. Segredos
são decifrados somente em memória para calcular esses indicadores; nenhum
valor secreto ou ciphertext é enviado à página. Criação, edição, exclusão e
sincronização com o coletor também são atendidas pelo NestJS. Campos secretos
vazios na edição preservam o valor; alterações sensíveis invalidam aprovações
e pausam os equipamentos associados.

A transação do banco não inclui os arquivos nem o HTTP do coletor. Se a
sincronização falhar após o commit, a alteração permanece salva e a tela mostra
um aviso em vez de sucesso. Não há retry automático persistente nesta etapa.
Depois de corrigir permissões, chave/senha ou disponibilidade do coletor, execute
`npm run build:server` e `node dist/server/cli.js credentials:sync 123`, substituindo
123 pelo ID do perfil afetado. Use o mesmo ambiente, APP_KEY e volume do serviço.
O comando também aceita IDs já excluídos para remover arquivos residuais; a
operação é repetível e não revela segredos. Retorno diferente de zero indica
falha e exige investigação da configuração/serviço sem registrar material secreto.
Após uma interrupção entre commit e sincronização, use esse mesmo procedimento.

GET /devices já é atendido pelo NestJS com login e setup concluído. A listagem
preserva busca por nome/hostname/IP, paginação de 25 itens, relações e opções
usadas pela tela existente. Controles de gestão e aprovação respeitam o papel
do usuário; a consulta é permitida também a viewers. A resposta contém apenas
os campos usados pela interface, sem senhas, variáveis livres, fontes de modelos
ou configurações completas da organização. O catálogo nativo é mantido em
config/oxidized-models.json, compartilhado com o adaptador PHP durante a migração.
GET /devices/:id/edit também usa NestJS, preservando campos, tags ordenadas,
indicadores de segredos preenchidos e a aba solicitada. IDs inválidos, ausentes
ou de equipamentos excluídos retornam 404. A consulta pode ser acessada por
viewers; controles de edição/aprovação seguem as permissões existentes. Somente
os indicadores booleanos das credenciais individuais são enviados ao navegador.
POST /devices também é atendido pelo NestJS para owner/administrator/operator,
com CSRF, validação de IP, portas, intervalos, referências e tags. O cadastro
sempre cria equipamentos desativados e pendentes, independentemente dos campos
recebidos; não resolve DNS nem conecta ao equipamento. Credenciais individuais
são cifradas no formato existente. Equipamento, vínculos de tags e auditoria são
atômicos; nomes ativos duplicados e referências ausentes retornam validação.
Tags informadas por lista são normalizadas e limitadas a 30; nomes acima de 64
caracteres são recusados antes da persistência. PUT/PATCH /devices/:id grava a
edição com as mesmas permissões e validações. Segredos vazios preservam o valor
anterior; mudanças em destino, transporte, driver ou autenticação desativam o
equipamento, limpam a aprovação e interrompem o agendamento na mesma transação
da edição, tags e auditoria. Alterações sem impacto nesses campos mantêm a aprovação.
Depois de uma invalidação, o servidor regenera known_hosts e recarrega o coletor.
Se essa etapa falhar, a tela informa que a alteração foi salva, mas a sincronização
falhou. Corrigida a causa, execute `node dist/server/cli.js devices:sync` com o
mesmo ambiente e volume para repetir a sincronização; o comando retorna código
não zero em caso de falha. Não há retry automático persistente nesta etapa.
DELETE /devices/:id também é atendido pelo NestJS para usuários com permissão de
inventário. A operação desativa e marca o registro como excluído, preservando
históricos de backup/coleta e vínculos, com auditoria na mesma transação. A
sincronização posterior remove o equipamento de known_hosts e recarrega o coletor.
Falhas externas geram aviso e podem ser recuperadas com `devices:sync`. Registros
excluídos deixam de aparecer nas páginas e retornam 404 em nova exclusão.
GET /devices/export usa NestJS para todos os usuários autenticados após setup.
O download mantém `netkeep-devices.csv`, UTF-8 com BOM e cabeçalhos nos três
idiomas. Seleciona apenas colunas de inventário, sem credenciais, e transmite
lotes de 500 registros respeitando o consumo da conexão. A exportação registra
auditoria antes do primeiro byte. O maior ID inicial limita a consulta: novos
registros posteriores não entram, mas alterações/exclusões durante a leitura
podem aparecer, pois não é um snapshot transacional completo.
Valores que podem ser interpretados como fórmulas por planilhas recebem um
apóstrofo inicial. Essa proteção altera o texto dessas células e o apóstrofo
permanece ao reimportar; revise esses nomes antes de uma reimportação. Aspas,
vírgulas e quebras de linha são escapadas no formato CSV.
A leitura de CSV para importação reconhece cabeçalhos nos três idiomas,
BOM, aspas escapadas e células com múltiplas linhas. Ela limita arquivos a 5 MiB,
10.000 registros e 128 colunas, rejeita cabeçalhos duplicados após tradução,
colunas obrigatórias ausentes e estruturas malformadas. Colunas desconhecidas
são descartadas; erros guardam apenas o número do registro e um código, sem
conteúdo das células. A interpretação é estrita quanto a aspas e não aceita o
escape não padrão de aspas com barra invertida.
POST /devices/import recebe um arquivo `.csv` ou `.txt` UTF-8 em memória, com
login, setup, CSRF e permissão de inventário. Excesso de tamanho no multipart
retorna HTTP 413; estrutura inválida retorna 422 antes de qualquer alteração.
Linhas válidas criam/atualizam equipamentos pelo nome e criam grupo/site quando
necessário; linhas inválidas são ignoradas e a resposta informa sua contagem.
Credenciais, tags, histórico, intervalo e timeout de equipamentos existentes
são preservados. Todos os registros importados ficam desativados e pendentes,
com aprovação e próximo agendamento limpos; nenhum campo CSV permite ativação.
As alterações válidas e a auditoria são confirmadas juntas. Falha de banco ou
auditoria desfaz a importação inteira; erros de validação por linha permitem
confirmar as linhas válidas. O coletor é sincronizado após o commit. Falhas nessa
etapa geram aviso e podem ser recuperadas com `devices:sync`. A coleta ainda precisa ser migrada.

A camada interna de aprovação em TypeScript já inclui NetworkTargetGuard e
DnsResolver. Ela preserva as faixas bloqueadas do backend anterior e rejeita
nomes/endereço dos serviços internos, zonas IPv6, loopback, link-local,
multicast e IPv4 mapeado em IPv6. Redes privadas continuam permitidas para
inventário, exceto quando o IP pertence a um serviço interno conhecido.
A resolução compara conjuntos de endereços canônicos para detectar mudanças
após aprovação. DNS usa timeout de 2 segundos e duas tentativas; ENODATA e
ENOTFOUND permitem serviços opcionais ausentes, enquanto outros erros bloqueiam
a validação, inclusive durante descoberta de endereços internos. As exceções
contêm somente códigos fixos. Os testes usam DNS simulado e não acessam a rede.
Esses componentes já estão conectados à aprovação; a integração à coleta permanece pendente.

SshHostKeyScanner já implementa a leitura interna das chaves públicas SSH no
backend TypeScript. Recebe somente IP literal validado e porta válida, revalida
o endereço com NetworkTargetGuard e executa ssh-keyscan sem shell, com timeout
interno de 8 segundos, prazo máximo de processo de 12 segundos e saída limitada
a 64 KiB. Normaliza as linhas para o endereço/porta consultados, valida o formato
da chave e calcula fingerprints SHA-256 compatíveis com OpenSSH, sem autenticar
nem enviar credenciais ou comandos ao equipamento. Falhas retornam códigos
fixos sem saída do processo. O binário ssh-keyscan deve estar disponível no
runtime final. Os testes incluem um servidor SSH efêmero em loopback, com guard
injetado exclusivamente no teste; o guard de produção continua bloqueando loopback.
O scanner já está integrado à aprovação no NestJS.

A rota `POST /devices/:id/revoke-approval` no NestJS exige proprietário ou
administrador, CSRF e confirmação de senha dentro de `AUTH_PASSWORD_TIMEOUT`
(padrão 900 segundos). A transação revalida o usuário, bloqueia o equipamento,
desativa coletas, marca a aprovação como revogada e limpa fingerprint de aprovação,
aprovador, data, endereços aprovados e próximo agendamento. Histórico, tags e
chave pública SSH são preservados. Auditoria e estado são atômicos. Após commit,
a confiança SSH é regenerada e o coletor recarregado; falha mantém a revogação
e apresenta aviso, com recuperação pelo comando `devices:sync`. A tela existente
continua usando a mesma rota e mensagens. A execução de coletas ainda depende da implementação PHP.

O catálogo de segurança do coletor está em `config/oxidized-security.json`: drivers
revisados e comandos permitidos preservam os valores anteriores. O backend Node
lê esse arquivo diretamente; o carregador PHP apenas mantém compatibilidade
enquanto os módulos restantes são migrados. `DeviceSafetyPolicy` já implementa
as decisões internas para aprovação e coleta: Telnet exige habilitação explícita,
modelos customizados exigem publicação, e Ruby livre ou drivers não revisados
exigem suas respectivas opções de risco. Aprovar esses dois últimos casos exige
proprietário; aprovar drivers revisados ou modelos guiados permite administrador.
Usuários inativos, operadores e visualizadores não podem aprovar. A coleta
reavalia as opções de risco sem exigir uma identidade interativa. Valores de
configuração diferentes do booleano `true`, transportes desconhecidos e fontes
de modelo desconhecidas são recusados. Esta política já participa da aprovação; a ligação à coleta está pendente. Nenhum componente visual mudou.

`ApprovalFingerprint` calcula e compara a identidade aprovada do equipamento
sem executar PHP. A serialização mantém a ordem dos campos, escapes JSON do
backend anterior e IDs bigint como números decimais sem perda de precisão.
As credenciais cifradas são decifradas somente para determinar se estão vazias
segundo a regra original; nenhum valor de segredo entra no hash. Unicode inválido,
IDs fora do intervalo bigint positivo e portas inválidas são recusados. A
comparação de hashes válidos usa tempo constante. Os testes possuem referências
produzidas pela serialização PHP com dados fictícios, incluindo Unicode, espaços
especiais e IDs acima do limite seguro de inteiros JavaScript. A limitação do
formato original permanece: trocar um segredo preenchido por outro não altera
esse hash; a invalidação transacional de mudanças sensíveis continua obrigatória.
O componente já participa da concessão de aprovação; a integração à coleta permanece pendente.

`POST /devices/:id/approve` já usa DeviceApprovalService no NestJS, com login,
setup, CSRF, proprietário/administrador, confirmação recente de senha e limite
de dez tentativas por usuário por minuto. O serviço revalida a identidade do
usuário e bloqueia equipamento, organização e modelo customizado durante a
avaliação. O mesmo lock serializa alterações de credenciais e equipamentos.
A resolução admite até 16 endereços; todos devem passar nas verificações.
Cada IP SSH é consultado diretamente, sem resolver novamente o hostname durante
a conexão. As chaves são reunidas e a resolução DNS é conferida novamente antes
de confirmar a aprovação. Falhas de rede/SSH são auditadas com códigos fixos.
A aprovação grava fingerprint, aprovador, endereços, chaves, estado e auditoria
na mesma transação, com o próximo agendamento entre zero e 10% do intervalo.
O coletor é sincronizado após o commit. Falha revoga automaticamente somente
a tentativa correspondente e tenta sincronizar novamente, retornando 503.
A migração `2026_10_21_000300_add_device_approval_attempt` adiciona UUID nullable
a `devices.approval_attempt`, preservando aprovações existentes e impedindo que
uma falha antiga revogue uma aprovação posterior. Se a auditoria da falha não
puder ser persistida, uma transação separada ainda tenta revogar a tentativa
e limpar a confiança SSH antes de propagar o erro sanitizado. O evento inicial
de aprovação permanece registrado; a ausência do evento de falha exige investigação.
A sincronização externa não integra a transação e não possui retry durável;
interrupção de processo entre commit e sincronização ainda exige `devices:sync`.
A aprovação pode manter locks durante as consultas DNS/SSH, limitadas pelos
timeouts desses componentes. Nenhum comando é enviado ao equipamento.

O histórico JSON de coleta já está disponível no NestJS em
`GET /devices/:id/collection-runs` e `GET /collection-runs/:uuid/events`.
As rotas exigem autenticação e setup concluído e respondem com `no-store, private`.
A listagem preserva o contrato da tela, paginação de 25 itens, ordem decrescente
de ID e filtros de status, origem e intervalo inclusivo de datas de criação.
Datas inválidas, intervalos invertidos, IDs e cursores fora do domínio são recusados.
Eventos retornam até 200 itens, em ordem crescente, após o cursor informado.
A serialização mantém datas UTC, duração, solicitante, execução pai e metadados
de disponibilidade do trace. Caminho cifrado, checksum, versão de criptografia
e metadata interna da execução nunca entram nas respostas. Proprietário e
administrador recebem referência do coletor, mensagem técnica e contexto dos
eventos; operador e visualizador recebem somente os campos básicos. Equipamentos
excluídos não têm listagem, mas execuções históricas continuam consultáveis por
UUID, preservando o comportamento anterior. A disponibilidade do artefato reflete
expiração e purga no banco, sem verificar a presença física do arquivo. Esta etapa
não executa coletas nem fornece streaming SSE ou download de traces; esses fluxos
ainda precisam ser migrados. Os componentes React permanecem inalterados.

A camada interna `CollectionEventsService` já grava eventos em TypeScript com
UUID idempotente. O mesmo UUID na mesma execução devolve o evento original, sem
alterá-lo; em outra execução, retorna `event_id_replayed`, inclusive em corridas
concorrentes. A persistência usa `ON CONFLICT DO NOTHING` e consulta posterior,
sem abortar transações por duplicidade. Código, origem e nível aceitam somente
identificadores ASCII limitados, e IDs/datas inválidos são recusados.
`TechnicalSanitizer` remove credenciais reconhecidas, autenticação em URLs,
Bearer/Basic, chaves privadas completas ou incompletas e controles de mensagens.
Mensagens acima de 64 KiB são substituídas integralmente; as demais são
sanitizadas antes do corte UTF-8 de 2 KiB. Contextos ocultam chaves sensíveis e
limitam 50 entradas por objeto/array, profundidade oito e orçamento de 500 valores.
Ciclos são substituídos, getters não são executados, objetos especiais são
descartados e chaves maiores que 256 bytes são ignoradas. A sanitização é uma
defesa adicional: os chamadores continuam proibidos de enviar configurações
coletadas ou credenciais como contexto técnico. O serviço ainda não está ligado
aos callbacks do coletor nem ao worker de execução. Não há nova rota pública
nesta etapa, nem alteração visual.

`CollectionStateService` implementa internamente conclusão e cancelamento em
TypeScript. Sucesso aceita somente uma execução em `running`; cancelamento
aceita `dispatched` ou `running`. Estados terminais e solicitações repetidas
não geram novos eventos. O lock compartilhado de equipamentos/credenciais,
seguido dos locks de equipamento e execução, serializa as transições. Estado,
data de conclusão, código de erro e evento são confirmados na mesma transação;
falha do evento desfaz também a mudança do estado operacional do equipamento.
Sucesso de uma coleta normal limpa falhas consecutivas e marca o equipamento
como saudável somente se ele continua ativo, aprovado e não excluído.
Diagnósticos não alteram esse estado, e resultados tardios não sobrescrevem
equipamentos desativados ou revogados. Cancelamento preserva o estado operacional
do equipamento e aceita apenas códigos técnicos limitados, sem mensagens livres.
`classifyCollectionError` preserva os códigos e a precedência do classificador
anterior: autenticação, conexão recusada, limite da coleta, timeout de conexão,
prompt, chave SSH, driver e falha genérica. Nenhuma mensagem bruta é devolvida
como código. Esses serviços ainda não estão conectados aos callbacks e workers;
o tratamento de falhas com reagendamento e o despacho possuem serviços internos; a integração com workers e callbacks continua pendente.

`CollectionRequestService` já implementa o enfileiramento interno no backend
TypeScript. Solicitações manuais exigem usuário ativo com permissão de inventário;
diagnóstico e bypass do cooldown exigem permissão de sistema. A identidade é
revalidada sob lock. Solicitações automáticas usam o serviço interno sem usuário.
Antes de aceitar ou reutilizar uma execução pendente, o serviço verifica se o
equipamento está ativo/aprovado, confere fingerprint, política e vínculo do modelo
e valida novamente o conjunto de endereços aprovado. Mudança de segurança ou DNS
invalida a aprovação e gera auditoria na transação; a confiança SSH é sincronizada
após o commit. Falhas dessa sincronização exigem recuperação por `devices:sync`.
Pedidos concorrentes para o mesmo equipamento devolvem a execução pendente;
o modo `rejectActive` informa conflito. O cooldown manual usa
`NETKEEP_MANUAL_COLLECTION_COOLDOWN`, padrão 300 segundos, inteiro entre zero e
2147483647; configuração inválida impede construir o serviço. Bypass não cria
uma segunda execução quando já existe uma pendente.
Execuções futuras entram em `cooldown`, as demais em `queued`; prioridades são
200 para diagnóstico, 100 para manual e zero para as demais. Retry pode vincular
uma execução pai do mesmo equipamento e deve avançar sua tentativa em uma unidade.
Criação, cooldown manual e eventos `queued`/`retry_scheduled` são atômicos.
`requestInTransaction` recebe um cliente PostgreSQL transacional para composição
com o futuro tratamento de falhas; seu chamador deve sincronizar a confiança
depois do commit quando o resultado indicar invalidação. O método `request` já
faz essa sincronização. As rotas de solicitação e o dispatcher ainda não utilizam
esse serviço, portanto a execução de coleta continua dependendo do PHP.

`CollectionFailureService` completa o tratamento interno de falhas: aceita
execuções `running`/`dispatched`, grava `failed` com data e código e incrementa
falhas consecutivas somente para equipamentos ainda ativos/aprovados e não
excluídos. `last_error` recebe uma mensagem fixa em português, inglês ou espanhol;
a mensagem técnica passa pelo sanitizador antes de entrar no evento.
As tentativas um, dois e três podem criar retries após 60, 300 e 900 segundos,
respectivamente; a quarta encerra o ciclo. Diagnósticos não alteram saúde nem
criam retry. Estado do pai, saúde, retry e eventos pertencem à mesma transação.
Notificações repetidas retornam sem incrementar contadores ou criar tentativas.
Se a validação para retry detectar mudança de segurança/DNS, a falha original
e a invalidação são confirmadas sem novo retry; a confiança SSH é sincronizada
após o commit. Falha de persistência desfaz a operação inteira.
`failInTransaction` recebe PoolClient para composição futura com callbacks;
o chamador deve sincronizar confiança após commit quando `invalidated` for true.
`fail` já faz isso. A opção interna `recordEvent: false` serve a chamadores que
já registraram o evento recebido e não elimina os eventos do reagendamento.
Esse serviço ainda não está ligado ao worker ou às rotas internas do coletor.

`CollectionDispatchService` prepara somente execuções `dispatched` não diagnósticas.
Revalida aprovação, política, endereços DNS e fingerprints SSH consultando os IPs
aprovados antes de persistir `running` e o evento de início. Mudanças de segurança
cancelam a execução e invalidam a aprovação com auditoria atômica; confiança é
sincronizada depois do commit. Uma segunda transação revalida o equipamento antes
da chamada ao coletor, mantendo o bloqueio durante essa chamada.

`OxidizedClient.collect` aceita somente UUID e solicita `GET /node/next/:uuid`,
sem redirects ou repetição HTTP automática. Rejeição aciona o serviço de falhas e
seu reagendamento limitado. Chamadas concorrentes de despacho não reenviam a mesma
execução. Diagnósticos exigem o fluxo separado de sandbox, ainda não migrado.
O serviço não está conectado ao worker. Persistência e aceite externo não são
atômicos: interrupção após a solicitação pode deixar uma execução `running` sem
confirmação local. A recuperação por timeout está descrita abaixo e ainda precisa ser ligada ao processo permanente.
Nenhum comando de configuração é enviado aos equipamentos.

`CollectionQueueService.claim` seleciona execuções `queued`/`cooldown` já vencidas
por prioridade, data e ID, reservando vagas como `dispatched` junto com os eventos
na mesma transação. Conta `dispatched` e `running` no limite global, usa
`collection_concurrency` da organização ou `NETKEEP_COLLECTION_CONCURRENCY`
(padrão 5, limitado a 1–20), e `NETKEEP_SITE_COLLECTION_CONCURRENCY` (padrão 2,
limitado a 1–2). Equipamentos sem local têm contagem individual. Uma classificação
SQL por local evita que filas de locais saturados ocultem outras vagas.
Retorna ID e origem para que o futuro worker separe diagnósticos do coletor normal;
reservar uma vaga não envia a coleta nem inicia o sandbox.

`CollectionScheduleService.scheduleDue` percorre equipamentos aprovados e
habilitados em lotes de 250, revalida vencimento sob lock e usa o serviço de
solicitações. Enfileiramento e próxima data são atômicos; a data usa o relógio do
banco e intervalo mais jitter de até 10% (mínimo de um segundo para o teto).
Uma execução já pendente é reutilizada e a data avança. Invalidações de segurança
são confirmadas antes da sincronização externa. Erros de persistência interrompem
o ciclo e propagam erro sanitizado; equipamentos anteriores já confirmados não
são revertidos. Os dois serviços ainda são internos: integração com o processo
scheduler/worker e callbacks continuam pendentes; a recuperação por timeout
possui serviço interno descrito abaixo. O runtime PHP ainda não pode ser removido.

`CollectionRecoveryService.recover` percorre execuções interrompidas em lotes de
100, revalidando estado e prazo sob os mesmos locks usados pelo despacho e pelos
callbacks. Reservas `dispatched` há pelo menos dois minutos voltam a `queued`,
limpam `dispatched_at` e recebem evento `queued` com motivo `dispatch_timeout`.
O despacho TypeScript confirma `running` antes de chamar o coletor; por isso a
recuperação de reservas não deve ser usada em runtimes que enviem antes desse
commit. Execuções `running` que excedem o timeout do equipamento mais 60 segundos
são finalizadas por `CollectionFailureService` com `collection_timelimit`,
preservando o retry limitado e a exclusão de diagnósticos desse retry.

Transição, saúde, eventos e eventual execução filha são atômicos. Invalidações
ocorridas na validação do retry são sincronizadas após commit. Datas ausentes não
são inventadas: registros sem `dispatched_at`/`started_at` ficam fora da recuperação
automática. O timeout local não prova que o motor remoto parou; a recuperação não
oferece execução exatamente uma vez. O serviço ainda não é executado por um
processo permanente, e o runtime PHP segue necessário até a integração completa.

`POST /internal/oxidized/events` agora é atendido por `OxidizedEventsController`.
A rota usa `OXIDIZED_INTERNAL_TOKEN` e exige Host HTTP `app` (porta opcional),
ignorando `X-Forwarded-Host` para essa decisão. O token é comparado por hashes de
tamanho fixo em tempo constante. Token ausente/vazio falha fechado. Essa rota
específica não usa sessão nem CSRF; a autenticação interna ocorre antes do parser.
Aceita somente JSON sem compressão, limitado a 8192 bytes inclusive em streaming,
e até 240 solicitações por minuto por endereço da conexão direta. Respostas têm
`Cache-Control: no-store`, sem cookies de sessão.

A entrada aceita os três eventos do reporter (`node_success`, `node_fail`,
`post_store`), UUIDs e datas RFC3339 com timezone, incluindo nanossegundos. Campos
opcionais mantêm os limites do contrato anterior; campos extras e `node_ip` não
são persistidos. Eventos novos devem estar entre cinco minutos atrás e um minuto
à frente. A busca considera execuções criadas nos últimos dez minutos e os estados
aceitos pelo contrato anterior. Ausência de execução elegível responde 202 com
`accepted: false`; equipamento inexistente responde 404. UUID de evento já gravado
retorna 202 para o mesmo equipamento, mesmo fora da janela, e 409 para outro.

`OxidizedEventsService` serializa associação e efeitos sob lock. Evento recebido,
falha, saúde e retry são transacionais; falha de persistência permite repetir o
mesmo evento sem perder seus efeitos. Mensagens/contexto passam pelo sanitizador.
`node_success` grava `engine_succeeded`; `post_store` grava `configuration_stored`.
Esses eventos não concluem a coleta diretamente. A reconciliação dos eventos persistidos é executada pelo comando
`backups:reconcile`, descrito abaixo; ainda não há agendamento permanente desse
comando. O reporter usa o
UUID do equipamento, não o da execução: a janela temporal reduz ambiguidades, mas
não garante correlação inequívoca de eventos atrasados com novas tentativas.
Callbacks de trace, inventário interno e processos permanentes continuam pendentes.

`server/backups/git-history.ts` fornece leitura Git em TypeScript para a futura
reconciliação e as telas de configurações. Preserva caminhos `default/<uuid>` ou
`group-<id>/<uuid>` e usa `OXIDIZED_GIT_PATH` (padrão
`storage/app/oxidized/repository`). Exige repositório não bare com diretório `.git`.
`versions` acompanha renomes, retorna hash/data/autor/assunto e limita a consulta a
1–1000 entradas (padrão 50); campos são separados por NUL para preservar tabs no
assunto. `content` e `diff` aceitam somente `HEAD` ou hashes hexadecimais de 7–40
caracteres. UUID e ID de grupo são validados antes de compor o caminho.

Comandos usam `execFile` sem shell, timeout de 15 segundos e saída máxima de 8 MiB.
Excesso, timeout, revisão inexistente e falhas do repositório retornam erro
`git_repository_unavailable`, sem stderr, conteúdo ou caminhos sensíveis.
Pager, replace objects, fsmonitor, hooks, verificação automática de assinaturas,
diff externo, textconv e protocolos de
transporte são desabilitados; ambiente Git externo e configurações globais/do
sistema não são herdados. Não há escrita nem comandos de rede por esse adaptador.
Repositório sem commits não é tratado como histórico vazio: falha fechado.
A reconciliação transacional usa esse adaptador pelo comando descrito abaixo.
Entrega de alertas e integração das telas de configuração ainda dependem da
migração; o adaptador Git não conclui coletas por conta própria.

`BackupReconciliationService` registra o resultado de uma coleta normal em
`backup_runs` e conclui a execução na mesma transação que atualiza a saúde e as
datas do equipamento, grava o evento `success` e enfileira alertas de recuperação
ou mudança. Revalida estado `running`, aprovação, habilitação e exclusão lógica;
diagnósticos e resultados anteriores ao início não alteram backups. Uma execução
já vinculada a backup não gera outro registro ou alerta. Coletas sem mudança podem
referenciar um commit anterior; `changed` só é verdadeiro para commit novo da
execução quando já havia backup anterior. Metadados de autor/assunto são sanitizados.

Falha de leitura Git aciona `configuration_history_unavailable` e o retry limitado.
Ausência de versão pode manter a coleta aberta para aguardar persistência; esse é
o comportamento do processamento de `post_store`. O serviço interno também pode
exigir persistência e registrar `configuration_not_persisted`. A recuperação por
timeout continua sendo necessária para execuções que nunca obtêm configuração.

Para processar eventos `configuration_stored` de execuções normais ainda em
andamento, com o banco e o Git montados/configurados para a instância de teste:

```bash
npm run build:server
node dist/server/cli.js backups:reconcile
```

O comando usa as variáveis existentes de PostgreSQL, `APP_KEY` (ou arquivo da
chave), `APP_PREVIOUS_KEYS` e `OXIDIZED_GIT_PATH`; em falhas que invalidem aprovação,
a sincronização usa as configurações existentes do Oxidized. Processa lotes de
100 e imprime somente contadores JSON `created`, `failed` e `recovered`. Falhas
operacionais encerram com código 1 e `backup_reconciliation_failed`, sem detalhes
sensíveis. Commits de execuções anteriores no mesmo lote permanecem confirmados.
Não execute junto ao reconciliador PHP na mesma instância durante a migração.

Alertas são persistidos em `jobs`, fila exclusiva `netkeep.alerts`, com payload
JSON versão 1 e tipo `notification`; não são objetos PHP serializados. O payload
contém evento, chave de tradução e contexto permitido (ID/nome do equipamento e,
quando aplicável, hash do commit). Inserção é atômica com o backup. **O consumidor
TypeScript dessa fila ainda não foi implementado: alertas permanecem pendentes**,
sem envio. Não direcione um worker PHP a essa fila. O comando de reconciliação
não possui agendamento automático; consulta periódica do estado do motor,
reconciliação de commits sem execução vinculada e integração dos demais processos
continuam pendentes. Leituras Git mantêm o lock global por até o timeout do
subprocesso e podem aumentar a espera de callbacks e outras operações.

`node dist/server/cli.js backups:poll` consulta `GET /nodes.json` do motor usando
`OXIDIZED_URL` e `OXIDIZED_HTTP_TIMEOUT`, além das mesmas configurações de banco,
Git e chaves do reconciliador. `EngineReconciliationService` relaciona somente
execuções normais `running` de equipamentos ativos/aprovados, em lotes de 100,
com UUID e horário de término do motor. Resultado anterior ao início é ignorado.
Estados `success`, `done`, `unchanged` e `no_change` passam pela confirmação Git;
`error`, `failed` e `no_connection` falham transacionalmente com retry limitado.
Alerta `failure` só é enfileirado quando o equipamento ainda não estava `failing`.
Repetições concorrentes não duplicam backup, retry ou alerta.

A resposta do motor é limitada a 8 MiB e 50 mil itens. Só UUID, estado reconhecido
e horário com timezone são mantidos; bootstrap, campos extras e registros
malformados são descartados. Redirects continuam bloqueados. API indisponível,
resposta inválida ou excessiva retorna `available: false` sem alterar execuções.
O comando imprime `available`, `created`, `failed` e `recovered`; indisponibilidade
do motor é informada no JSON com saída 0, enquanto erro operacional do processamento
retorna saída 1 e `backup_reconciliation_failed`. Não imprime detalhes dos nós.

O comando não agenda sua próxima execução nem substitui o scheduler ainda em
migração. Também não faz a reconciliação de commits sem execução vinculada.
Alertas `failure` usam a mesma fila JSON `netkeep.alerts`, cujo consumidor continua
pendente. A correspondência por UUID do equipamento e horário preserva o protocolo
atual, mas não resolve de forma inequívoca eventos atrasados entre tentativas.
