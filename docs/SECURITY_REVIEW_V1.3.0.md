# Revisão de segurança da v1.3.0

Data da revisão: 29 de dezembro de 2026.

## Escopo

A revisão cobre a API REST v1, os tokens pessoais, a fila de aprovações, o
acesso por IP, o servidor MCP e o OAuth 2.1 para clientes MCP. Um revisor
independente leu o código à procura de bypass de autorização, aprovação
implícita, vazamento de segredos e confusão entre tokens. Cada achado foi
reproduzido por um teste que falhava antes da correção.

## Tokens e autenticação

- `/api/v1` aceita somente tokens pessoais Sanctum, sem sessão nem cookies, e
  `/mcp` aceita tokens pessoais e tokens OAuth com o escopo `mcp:use`;
- escopos ficam limitados à função, que é conferida de novo em cada
  requisição. A validade é obrigatória, e as redes de origem são verificadas
  na autenticação;
- mudança de senha, função ou status revoga os tokens pessoais e as sessões
  OAuth da conta;
- o MCP descarta o cookie do Passport e exige um token OAuth real quando o
  guard `mcp` autentica;
- a identidade interna das sub-requisições do MCP fica num atributo que não
  vem de cabeçalhos nem do corpo. A sub-requisição passa pelos escopos, pela
  função, pelos limites e pela idempotência.

## Aprovações

Achados corrigidos:

- **Alto.** O painel não mostrava os valores pedidos. Um token roubado podia
  pedir a troca do e-mail de um administrador com uma justificativa inocente.
  **Aprovações** e a resposta da API passaram a listar os valores atuais e os
  solicitados, com segredos apenas indicados como alterados;
- **Alto.** Um operador podia mudar o endereço de um equipamento depois do
  pedido de aprovação, e a aprovação fixaria a chave SSH de outro host. Os
  pedidos de aprovação, coleta forçada e diagnóstico ficaram presos à
  impressão digital da conexão e falham com `precondition_failed` depois de
  uma edição;
- **Médio.** Um administrador podia aprovar um pedido do proprietário que
  executaria ações exclusivas dele. Agora quem decide precisa ter pelo menos a
  função de quem pediu;
- **Médio.** A execução só verificava se o token pessoal existia. Ela passou
  a exigir um token dentro da validade ou, no OAuth, um cliente ativo e uma
  sessão não revogada.

Os pedidos continuam limitados a 20 pendentes por pessoa, com payload cifrado,
expiração em 60 minutos, uma única execução sob trava e confirmação de senha
para aprovar. Transferência de propriedade, recursos perigosos, atualizações
e restauração não existem na API nem no MCP.

## Integrações, idempotência e HTTP

Achados corrigidos:

- **Médio.** Um token com `integrations:write` podia apontar uma fonte de
  inventário para outro host e sincronizar, enviando o token guardado. A
  troca de protocolo, host ou porta exige um novo token, na API e no painel;
- **Baixo.** Clientes OAuth da mesma pessoa compartilhavam o espaço das
  chaves de idempotência. A chave ficou vinculada ao token e, no OAuth, ao
  cliente e à sessão. O hash da requisição inclui a consulta da URL;
- **Baixo.** Com a API por HTTP habilitada, `/mcp` aceitava qualquer bearer.
  Por HTTP, só tokens pessoais válidos são aceitos, e o OAuth exige HTTPS;
- **Baixo.** A idempotência rodava antes da checagem de escopo em algumas
  rotas. Escopos, função e limites agora vêm antes da repetição de uma
  resposta.

## Risco aceito

`If-Match` continua opcional nas alterações. Ele evita a perda de alterações
concorrentes, mas não contorna nenhuma permissão. Clientes que precisam dessa
garantia devem enviar o `ETag` recebido.

## OAuth

- somente o fluxo de código de autorização, com PKCE S256 obrigatório, recurso
  conhecido (RFC 8707) e escopos dentro da função;
- tokens de acesso de uma hora e refresh token trocado a cada uso;
- URIs de redirecionamento HTTPS, ou HTTP somente em loopback, sem credenciais
  nem fragmento;
- registro dinâmico desligado por padrão, e clientes registrados ficam
  bloqueados até a aprovação;
- o consentimento confere CSRF e o `auth_token` do Passport;
- `/oauth` e `/.well-known` respondem 403 por HTTP.

## Validações

- PHPUnit na imagem PHP 8.4.29: 600 testes, 12 pulados;
- PHPStan, Pint, ESLint, Prettier, TypeScript, catálogos de tradução e build
  Vite sem falhas;
- ensaio de atualização a partir da v1.2.0 assinada, com as migrações no
  PostgreSQL 18.7.

## Resultado

Depois das correções, a revisão não encontrou bypass de autorização,
aprovação implícita nem exposição de segredos. As ações críticas continuam
fora da API. A release publica o painel e o updater como `1.3.0` e a revisão
imutável do motor como `1.0.0-r2`.
