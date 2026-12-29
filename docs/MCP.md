# Conectar um cliente MCP ao NetKeep

O servidor MCP roda no serviço `app` e usa as rotas da API REST do NetKeep.
Em **Preferências → Tokens de API**, crie um token pessoal para o cliente.
Escolha apenas os escopos necessários e defina a validade e as redes de origem.
Guarde o valor no gerenciador de segredos do cliente.

## HTTP

Selecione o transporte Streamable HTTP e configure a URL
`https://netkeep.example.test/mcp`, substituindo o domínio pelo da instalação.
Envie o cabeçalho abaixo em todas as requisições, com o valor completo do token.

```http
Authorization: Bearer <token-pessoal>
```

Para acesso por IP, consulte [Acesso à API por domínio e IP](ADMINISTRATION.md#acesso-à-api-por-domínio-e-ip).
Com a CA interna, instale a raiz no cliente e mantenha a validação TLS ativa.

## Entrada e saída padrão (stdio)

O comando no ambiente da instalação é `docker compose exec app php artisan mcp:start netkeep`.
Para um cliente MCP, configure o diretório do Compose como diretório de trabalho,
injete `NETKEEP_MCP_TOKEN` no ambiente do cliente e passe a variável ao processo
sem abrir um terminal interativo.

```sh
docker compose exec -T -e NETKEEP_MCP_TOKEN app php artisan mcp:start netkeep
```

O servidor verifica o token na inicialização e a cada mensagem. A origem é
`127.0.0.1` e precisa estar autorizada se o token tiver restrição de rede.
O processo termina se o token faltar, expirar, for revogado ou perder acesso.

## Ferramentas e recursos

Cada operação do [OpenAPI](api/openapi.json) gera uma ferramenta com o
`operationId` em `snake_case`. Por exemplo, `listDevices` vira `list_devices`.
A lista depende da função da pessoa e dos escopos do token. Consulte
`netkeep://me` para conferir a identidade, a função e os escopos, e
`netkeep://openapi` para ler o contrato completo.

Passe os parâmetros de caminho, filtros e campos JSON no mesmo objeto de argumentos.
Por exemplo, use `{"search":"core","limit":10}` em `list_devices`.
Em POST, repita a mesma `idempotency_key` com o mesmo conteúdo para recuperar
a resposta por até 24 horas. Em PATCH e DELETE, passe em `if_match` o valor
de `_meta.etag` da última leitura quando disponível. Se a versão mudou,
releia o recurso antes de tentar novamente.

## Aprovações e limites

Uma ferramenta sensível cria uma solicitação pendente. Uma pessoa precisa
revisá-la e confirmar com a senha em **Aprovações** (`/approvals`) em até
60 minutos. A resposta 202 confirma a solicitação, sem garantir execução.
Operações críticas, como restauração e transferência de propriedade, ficam
fora do MCP. A auditoria registra a origem `mcp`.

O limite geral é de 120 requisições por minuto por token, com até 30 escritas
por minuto e limites adicionais por operação. Por HTTP, tanto a mensagem MCP
quanto a chamada interna à API consomem o limite geral. Em caso de
`rate_limited`, aguarde antes de repetir. As listas usam cursores e aceitam
até 100 itens por página.
