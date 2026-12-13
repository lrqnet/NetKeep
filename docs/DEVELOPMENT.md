# Desenvolvimento e testes locais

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
docker compose logs --follow app worker backup-worker notification-worker scheduler oxidized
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
  golang:1.27.5-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 \
  sh -c 'test -z "$(gofmt -l .)" && go test ./...'

docker run --rm -v "$PWD:/src" -w /src/sandbox-controller \
  golang:1.27.5-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 \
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

O teste exige um projeto vazio. Se encontrar contêineres, volumes ou redes
existentes, preserva os dados e encerra. Use um nome livre em
`NETKEEP_E2E_PROJECT` ou remova somente o laboratório descartável da rodada
anterior com o comando abaixo. O script ignora o `.env` da instalação e
desativa os perfis de implantação. A jornada percorre as etapas a seguir.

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

A jornada noturna também recupera uma cópia sintética da integração S3
em contêineres descartáveis sem saída de rede e importa o resumo no painel
de teste. Para incluir essa etapa localmente, use o Docker local com socket
em `/var/run/docker.sock` e a imagem de produção sem o `.env` dos testes.
Use a versão candidata da política de release para validar a compatibilidade
com o backup de teste.

```bash
ids="$(mktemp -d)"
version="$(jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+$"))' .github/release-policy.json)"
docker build --target production --build-arg NETKEEP_VERSION="v$version" \
  --iidfile "$ids/drill" .
NETKEEP_E2E_DRILL_IMAGE_ID="$(cat "$ids/drill")" ./scripts/e2e-test.sh all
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

Para ensaiar também a recuperação de um arquivo completo vindo do R2, habilite
`NETKEEP_R2_ARCHIVE_TESTS=true` junto com o teste R2 e a suíte E2E em uma instalação
descartável autorizada. O teste gera uma senha aleatória por execução, envia
apenas o arquivo cifrado, confere o tamanho e o SHA-256 do download e o usa
nas etapas de validação e restauração do laboratório. A senha fica no volume
privado do ensaio. As credenciais do R2 não devem ser usadas em produção.
O teste adicional permanece desativado na execução noturna padrão.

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

Requer PHP 8.4.28+ ou 8.5.13+ nas respectivas linhas, Composer 2, Node.js 22 e
PostgreSQL. Versões anteriores não contêm as correções das CVE-2026-109618 e
CVE-2026-109619.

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
