# API REST do NetKeep

A API v1 fica em `/api/v1` no serviço `app` e é descrita em
[OpenAPI 3.1](api/openapi.json). O mesmo contrato gera as ferramentas do
[servidor MCP](MCP.md). Os detalhes das áreas administrativas estão em
[Administração pela API v1](api/administracao.md).

## Endereços

- Pelo domínio: `https://netkeep.example.test/api/v1`, com o certificado
  canônico.
- Por IP: cadastre o endereço em **Sistema → Endereços IP da API**. O Caddy
  emite um certificado da CA interna para esse IP, que atende somente `/api`,
  `/mcp`, `/oauth` e `/.well-known`. Baixe a raiz da CA na mesma página e use
  `curl --cacert netkeep-root-ca.crt https://192.0.2.10/api/v1/me`.
- HTTP sem TLS por IP só funciona com o recurso perigoso **API e MCP por IP via
  HTTP (tokens em texto claro)**, limitado às redes de origem cadastradas e
  auditado. OAuth nunca funciona sem HTTPS.

## Tokens

Em **Preferências → Tokens de API**, cada pessoa cria tokens com prefixo
`nk_`. O valor aparece uma única vez e o banco guarda apenas o hash.

- Os escopos nunca passam da função de quem cria o token.
- A validade é obrigatória: 90 dias por padrão e no máximo 365.
- Redes de origem opcionais limitam os IPs que podem usar o token.
- Cada pessoa mantém até 25 tokens. O proprietário vê e revoga os tokens de
  todos.
- Trocar a senha ou a função, ou desativar a conta, revoga todos os tokens da
  pessoa, inclusive os tokens OAuth.

Envie o token no cabeçalho `Authorization: Bearer <token>`. A API não aceita
cookies de sessão e não responde a CORS.

| Escopo                                                                 | Função mínima |
| ---------------------------------------------------------------------- | ------------- |
| `status:read`, `devices:read`, `configurations:read`, `approvals:read` | Leitor        |
| `devices:write`, `collections:run`                                     | Operador      |
| Demais escopos                                                         | Administrador |
| `updates:read`                                                         | Proprietário  |

## Convenções

- Erros seguem o RFC 9457 (`application/problem+json`) com o campo `code`,
  explicado em `https://netkeep.dev/docs/api-errors/`.
- Listas usam `cursor` e `limit` de 1 a 100 e devolvem `meta.next_cursor`.
- `POST` aceita `Idempotency-Key`. A mesma chave repete a primeira resposta por
  24 horas e recusa um corpo diferente.
- Recursos alteráveis devolvem `ETag`. Envie o valor em `If-Match` no `PATCH`
  ou `DELETE`; uma versão desatualizada recebe 412.
- Cada token faz até 120 requisições por minuto, das quais até 30 de escrita.
- A auditoria registra a origem `api` ou `mcp`, o token ou o cliente OAuth e
  o IP.

## Aprovações e limites

Operações sensíveis respondem 202 com uma solicitação de aprovação e o
cabeçalho `Location`. Em **Aprovações**, o painel mostra os valores atuais e
os solicitados, com segredos apenas indicados como alterados, e a resposta da
API traz a mesma lista em `changes`. Aprova ou recusa, com confirmação de
senha, quem tem a função exigida e pelo menos a função de quem pediu. A
solicitação expira em 60 minutos e executa uma única vez. Na execução, o
NetKeep confere de novo a função de quem pediu, o token ainda válido ou a
sessão OAuth ainda ativa e o estado do objeto. Se um equipamento mudou de
endereço, porta, transporte, credenciais ou modelo depois do pedido, a
execução falha com `precondition_failed`.

Transferência de propriedade, recursos perigosos, atualizações do NetKeep e
restauração não existem na API nem no MCP.

## Exemplos

```bash
TOKEN='1|nk_exemplo'
curl -H "Authorization: Bearer $TOKEN" https://netkeep.example.test/api/v1/me
curl -H "Authorization: Bearer $TOKEN" 'https://netkeep.example.test/api/v1/devices?limit=50'
curl -H "Authorization: Bearer $TOKEN" -H 'Idempotency-Key: core-01' \
  -H 'Content-Type: application/json' \
  -d '{"name":"core-01","ip_address":"192.0.2.10","port":22,"transport":"ssh","oxidized_model":"ios","backup_interval":3600,"timeout":20}' \
  https://netkeep.example.test/api/v1/devices
```

Equipamentos criados pela API ficam pendentes e desativados até a aprovação
técnica.
