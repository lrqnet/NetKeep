# Administração pela API v1

Use o prefixo `/api/v1` e os escopos descritos no [OpenAPI](openapi.json). As listas aceitam `cursor` e `limit` de 1 a 100. Para alterar um recurso, leia o `ETag` com GET e envie o valor em `If-Match` no PATCH. Um valor desatualizado resulta em HTTP 412.

- Qualquer perfil com `status:read` pode consultar `/status`. A resposta agrega equipamentos, cobertura e saúde do motor.
- Administradores e o proprietário podem gerenciar `/integrations/inventory`, resolver conflitos em `/integrations/conflicts` e testar canais em `/notifications/channels`. A sincronização e o teste têm limite de dez chamadas por minuto. Rotação de credencial de canal e portas SMTP especiais exigem confirmação de senha no painel.
- Em `/audit`, filtre pelo prefixo de `action`, pela origem `origin` ou por `api_token_id`. Os eventos retornam identificadores, IP, ação e horário, sem metadados livres.
- Escritas em `/users`, `/system` e `/data-protection/destinations` retornam HTTP 202. Consulte o endereço indicado por `Location` para acompanhar a aprovação. A solicitação expira em 60 minutos. Se o registro mudar antes da execução, releia os dados e revise a mudança antes de solicitar novamente.
- Apenas o proprietário pode consultar `/updates` e `/updates/operations`. Transferência de propriedade, restauração, autorização do Google Drive, alteração de recursos perigosos e controle das atualizações ficam fora da API.
