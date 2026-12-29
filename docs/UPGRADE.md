# Atualização

O NetKeep segue SemVer, detecta releases estáveis oficiais no máximo uma vez
por hora e separa a consulta de versões da instalação. A detecção funciona sem
socket Docker e sem depender do agente de atualização.

## Atualização da v1.2.0 para a v1.3.0

A v1.3.0 é instalada pelo painel a partir da v1.2.0, sem etapa no host. O
manifesto assinado exige a v1.2.0 como origem mínima e mantém desativados a
atualização automática e o rollback. Instalações na v1.1.0 precisam antes
[atualizar para a v1.2.0](#atualização-da-v110-para-a-v120).

Antes de começar, faça e valide um backup externo criptografado. A versão
adiciona a [API REST](API.md), o [servidor MCP](MCP.md) e o OAuth para
clientes MCP. Os três ficam sem acesso até que alguém crie um token ou aprove
um cliente. Na primeira inicialização, o serviço `init` gera o par de chaves
RSA do OAuth no volume de segredos. Inclua esse volume no backup do host: sem
ele, uma restauração em outra máquina gera chaves novas e os clientes MCP
precisam autorizar o acesso de novo.

No painel, abra **Atualizações** como proprietário, clique em **Verificar
agora** e confira a origem v1.2.0 e o destino v1.3.0. Clique em **Atualizar
agora**, confirme a senha e acompanhe o snapshot, a validação, o download, a
aplicação e o reinício. Ao final, a página mostra a v1.3.0 e deixa de oferecer
a atualização.

Para atualizar pelo terminal, verifique a assinatura antes de trocar o Compose.

```bash
(
  set -euo pipefail
  cd /opt/netkeep
  base='https://github.com/lrqnet/NetKeep/releases/download/v1.3.0'
  stage="$(mktemp -d ./.upgrade-XXXXXXXX)"
  curl -fsSLo "$stage/compose.yaml" https://github.com/lrqnet/NetKeep/releases/download/v1.3.0/compose.yaml
  curl -fsSLo "$stage/manifest.json" "$base/update-manifest.json"
  curl -fsSLo "$stage/bundle.json" "$base/update-manifest.sigstore.json"
  cosign verify-blob \
    --certificate-identity='https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.3.0' \
    --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
    --bundle "$stage/bundle.json" "$stage/manifest.json"
  digest="sha256:$(sha256sum "$stage/compose.yaml" | cut -d' ' -f1)"
  jq -es --arg digest "$digest" 'length == 1 and (.[0] | .schema == 1 and .version == "1.3.0" and
    .requires_host_steps == false and .compose_sha256 == $digest)' "$stage/manifest.json"
  unset COMPOSE_FILE COMPOSE_PROFILES
  export NETKEEP_IMAGE='' NETKEEP_OXIDIZED_IMAGE='' NETKEEP_UPDATER_IMAGE=''
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" config --quiet
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" --profile '*' config --images | sort -u > "$stage/images"
  jq -r '.images[]' "$stage/manifest.json" | sort -u > "$stage/signed-images"
  diff -u "$stage/signed-images" "$stage/images"
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" pull
  cp -p compose.yaml "$stage/compose.previous.yaml"
  docker compose --project-directory "$PWD" -f compose.yaml stop scheduler worker backup-worker notification-worker oxidized sandbox app
  mv "$stage/compose.yaml" compose.yaml
  docker compose --project-directory "$PWD" -f compose.yaml up -d --wait
  docker compose --project-directory "$PWD" -f compose.yaml ps --all
)
```

Um retorno manual à v1.2.0 depois das migrações mantém as tabelas novas sem
uso, mas tokens, aprovações pendentes e clientes MCP deixam de funcionar.
Prefira o [guia de restauração](RESTORE.md) com o backup feito antes da
atualização.

## Atualização da v1.1.0 para a v1.2.0

A v1.2.0 é instalada pelo painel a partir da v1.1.0, sem etapa no host. O
manifesto assinado exige a v1.1.0 como origem mínima e mantém desativados a
atualização automática e o rollback. Instalações na v1.0.13 precisam antes
seguir a [transição para a v1.1.0](#atualização-da-v1013-para-a-v110).

Antes de começar:

- Faça e valide um backup externo criptografado.
- Revise os modelos personalizados em Ruby bruto. O Oxidized 1.0.0 entrega a
  saída em binário, e textos não ASCII em expressões regulares ou concatenações
  precisam de literais binários, por exemplo `"é".b`. Os modelos guiados são
  regenerados pela migração, sem nova aprovação dos equipamentos.
- Quem usava "Lembrar de mim" precisará entrar novamente uma vez, porque a
  duração passa para 30 dias.

Pelo painel, siga o procedimento da v1.3.0 com a origem v1.1.0 e o destino
v1.2.0. Pelo terminal, use o mesmo script trocando `v1.3.0` e `1.3.0` por
`v1.2.0` e `1.2.0`.

Um retorno manual à v1.1.0 depois das migrações tem limitações. Usuários e
organização em francês veem a interface em inglês, e os modelos guiados com
texto não ASCII precisam ser publicados de novo no motor 0.38.1. Prefira o
[guia de restauração](RESTORE.md) com o backup feito antes da atualização.

## Atualização da v1.0.13 para a v1.1.0

O administrador do host pode preparar o updater para o proprietário concluir
a atualização pelo painel ou fazer toda a migração pelo terminal. Escolha
um dos procedimentos após a publicação dos artefatos assinados. A descoberta
pública mantém o botão bloqueado porque o updater da v1.0.13 exige PostgreSQL
18.4 e desconhece os novos workers. A transição para a v1.1.0 exige início
manual e não permite rollback automático.

Instalações mais antigas devem primeiro seguir o
[guia da v1.0.13](https://github.com/lrqnet/NetKeep/blob/v1.0.13/docs/UPGRADE.md).

### Antes de começar

Reserve uma janela de manutenção e aguarde o término das coletas e backups.
Use o diretório, o nome do projeto Compose e as variáveis de portas da
instalação atual. Os exemplos usam `/opt/netkeep`. Se o projeto tiver outro
nome, exporte o valor correto de `COMPOSE_PROJECT_NAME` antes de iniciar.
Confirme espaço livre e um destino de backup habilitado.

```bash
cd /opt/netkeep && docker compose -f compose.yaml exec app php artisan netkeep:backup
```

Guarde uma cópia criptografada fora do host e confirme que pode
[restaurá-la](RESTORE.md). Preserve também o Compose original. Verifique a
versão atual e confirme que não há atualização ou recuperação pendente.
Use Bash, curl, jq, Cosign, sha256sum e Docker com Compose.

### Opção 1. Preparar no host e concluir pelo painel

Use o diretório físico da instalação oficial v1.0.13 com o `compose.yaml`
original da release, sem arquivos de sobreposição ou perfis adicionais.
O preparador exige Docker local por socket Unix. A conta que o executa
precisa de acesso ao Docker, equivalente a acesso root no host. Verifique a
assinatura do script antes de executá-lo. A opção `--backup-confirmed` confirma
que você já validou a cópia externa e sua recuperação.

```bash
(
  set -euo pipefail
  cd -P /opt/netkeep
  base='https://github.com/lrqnet/NetKeep/releases/download/v1.1.0'
  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  for file in prepare-panel-update.sh prepare-panel-update.sigstore.json; do
    curl -q --proto '=https' --proto-redir '=https' -fsSL --max-time 60 \
      -o "$stage/$file" "$base/$file"
  done
  cosign verify-blob \
    --certificate-identity='https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.1.0' \
    --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
    --bundle "$stage/prepare-panel-update.sigstore.json" "$stage/prepare-panel-update.sh"
  bash "$stage/prepare-panel-update.sh" --backup-confirmed
)
```

O script confere o projeto, a versão de origem, as assinaturas dos dois
manifestos, o hash do Compose e os digests das imagens. Ele substitui apenas o
contêiner `updater`, verifica sua imagem e seu sinal de atividade e solicita à
aplicação uma consulta ao catálogo preparado da v1.1.0. Essa consulta pode
gerar um alerta de nova versão. O painel continua na v1.0.13 e os arquivos
`compose.yaml` e `.env` permanecem intactos durante a preparação.

1. Após o sucesso do script, entre como proprietário e abra **Atualizações**.
   Recarregue a página se já estiver aberta. Confira o destino v1.1.0.
2. Selecione **Atualizar agora** e confirme sua senha. Acompanhe a operação
   até o resultado final. O painel cria um snapshot local antes da migração.
3. Faça as verificações descritas em **Conferência e recuperação**.

Até iniciar a operação, evite **Verificar agora** e `docker compose up`.
A consulta manual ou horária pode recuperar a política pública e bloquear
o botão novamente. Recriar a pilha com o Compose antigo pode reinstalar o
agente anterior. Se isso ocorrer antes do início da operação, repita a
preparação. Se houver erro de assinatura, de imagem ou de saúde, interrompa
o procedimento e investigue a causa antes de prosseguir.

### Opção 2. Atualizar inteiramente pelo terminal

Este procedimento usa o manifesto público e dispensa o preparador. Os
comandos usam apenas `compose.yaml`. Se a instalação usa arquivos adicionais
ou perfis próprios, revise o conjunto completo e valide as adaptações antes
de prosseguir. Não inicie a migração pelo terminal com uma operação do painel
em andamento.

```bash
(
  set -euo pipefail
  cd /opt/netkeep
  base='https://github.com/lrqnet/NetKeep/releases/download/v1.1.0'
  stage="$(mktemp -d ./.upgrade-XXXXXXXX)"
  curl -fsSLo "$stage/compose.yaml" https://github.com/lrqnet/NetKeep/releases/download/v1.1.0/compose.yaml
  curl -fsSLo "$stage/manifest.json" "$base/update-manifest.json"
  curl -fsSLo "$stage/bundle.json" "$base/update-manifest.sigstore.json"
  cosign verify-blob \
    --certificate-identity='https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.1.0' \
    --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
    --bundle "$stage/bundle.json" "$stage/manifest.json"
  digest="sha256:$(sha256sum "$stage/compose.yaml" | cut -d' ' -f1)"
  jq -es --arg digest "$digest" 'length == 1 and (.[0] | .schema == 1 and .version == "1.1.0" and
    .requires_host_steps == true and .compose_sha256 == $digest)' "$stage/manifest.json"
  unset COMPOSE_FILE COMPOSE_PROFILES
  export NETKEEP_IMAGE='' NETKEEP_OXIDIZED_IMAGE='' NETKEEP_UPDATER_IMAGE=''
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" config --quiet
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" --profile '*' config --images | sort -u > "$stage/images"
  jq -r '.images[]' "$stage/manifest.json" | sort -u > "$stage/signed-images"
  diff -u "$stage/signed-images" "$stage/images"
  docker compose --project-directory "$PWD" -f "$stage/compose.yaml" pull
  cp -p compose.yaml "$stage/compose.previous.yaml"
  docker compose --project-directory "$PWD" -f compose.yaml stop scheduler worker oxidized sandbox app
  mv "$stage/compose.yaml" compose.yaml
  docker compose --project-directory "$PWD" -f compose.yaml up -d --wait
  docker compose --project-directory "$PWD" -f compose.yaml ps --all
)
```

### Conferência e recuperação

Nas duas opções, consulte `docker compose -f compose.yaml ps --all`.
Os serviços `init` e `database-init` devem terminar com código zero. Confirme
a versão no painel, o funcionamento de PostgreSQL, app, Oxidized, sandbox,
scheduler, updater e dos workers `worker`, `backup-worker` e
`notification-worker`. Valide o acesso ao histórico, uma coleta de teste e
um novo backup. Em caso de falha, preserve os volumes, o backup externo e,
quando disponíveis, o snapshot e o diretório de conferência da migração.
Siga o [guia de restauração](RESTORE.md) antes de
reabrir o acesso. Não use `docker compose down -v` nem restaure somente o
Compose anterior depois de migrar os dados.

## Atualizações pelo painel

A partir da v1.0.2, **Atualizações** permite:

- verificar agora ou aguardar a consulta horária agendada;
- revisar release, compatibilidade e indisponibilidade estimada;
- iniciar atualização manual com reautenticação explícita e pedido idempotente;
- acompanhar backup, validação, download, aplicação, reinício e health check;
- preservar progresso, falha e sucesso durante navegação, reload ou reinício;
- configurar atualização automática opcional para patch e minor da major
  instalada, por dias e janela no fuso da empresa.

Toda operação cria antes um snapshot completo local e criptografado. Um destino
local, S3 ou Google Drive pode receber uma cópia adicional. Os três snapshots de atualização
mais recentes são mantidos; o snapshot de uma falha é preservado.

Atualizações major são apenas manuais, exigem digitar a versão de destino e só
são aceitas quando o manifesto assinado declara suporte à origem e nenhuma
etapa externa obrigatória.

## Agente isolado

`netkeep-updater` não expõe porta nem API e usa `network_mode: none`. Laravel e
o agente trocam pedidos e estados por arquivos atômicos no volume
`update_exchange`. O agente verifica offline o bundle Sigstore, a identidade
exata do workflow oficial, hashes, versão, origem, imagens autorizadas e o
Compose antes de solicitar downloads ao daemon Docker.

O socket Docker equivale a acesso root no host. Por isso somente o updater o
recebe, com filesystem somente leitura, capabilities removidas, sem rede e com
limites de memória e processos. Atualizações automáticas ficam desligadas até o
proprietário reautenticar e aceitar explicitamente esse risco.

A partir da v1.1.0, uma atualização pelo painel exige autorização explícita
do manifesto. Para execução automática, a política também deve permitir
rollback seguro e manter a mesma versão principal. Falhas interrompem novas
tentativas automáticas para o mesmo destino.

Na aplicação, o agente interrompe os serviços que podem escrever nos dados.
Se essa etapa falhar, só tenta o Compose anterior quando o manifesto autoriza
rollback. O retorno de imagens não desfaz migrações. Uma instância temporária
do updater supervisiona a substituição do agente. O sucesso exige uma nova
instância saudável, as imagens esperadas, a versão correta e todos os serviços
ativos com health check aprovado. Em caso de falha nessa confirmação ou de
rollback inseguro ou malsucedido, o estado passa a `recovery_required`.
Preserve volumes e snapshot e siga o [guia de restauração](RESTORE.md).
Dispense o status somente depois de recuperar e verificar o ambiente.

## Integrações de inventário na v1.0.8

A v1.0.8 mantém as integrações com LibreNMS e NetBox somente leitura e passa
a reduzir falhas de sincronização manual a uma mensagem segura. Dados brutos da
origem externa, inclusive respostas, detalhes de transporte e tokens, não são
persistidos no estado da fonte, na auditoria ou na interface.

Antes de repetir uma sincronização, revise conectividade, token e permissões
da fonte. No código em desenvolvimento, todas as páginas são validadas antes
da gravação, e as alterações de uma sincronização usam uma transação de banco.
Equipamentos importados não são aprovados automaticamente.

## Mudanças de coleta e histórico na v1.0.7

A v1.0.7 trata indisponibilidade da chave SSH durante a aprovação como falha
operacional segura, sem aprovar parcialmente o equipamento. Coletas manuais
entram na fila imediatamente, e o hook `post_store` agenda a reconciliação da
execução sem aguardar o próximo ciclo do scheduler.

O acesso ao Git compartilhado passa a confiar somente no caminho exato do
repositório. Uma coleta só termina com sucesso depois que a configuração está
confirmada no histórico; falhas de acesso ou da primeira persistência geram
erro seguro e retry. O upgrade preserva o volume `oxidized_git` e não altera o
conteúdo das configurações já coletadas.

## Mudanças do fluxo na v1.0.6

A v1.0.6 adiciona `request_id`, último progresso e reconhecimento terminal às
operações existentes. As migrations são executadas automaticamente e não
alteram snapshots, histórico Git ou backups.

Ao selecionar **Atualizar agora**, o navegador confirma a senha em uma
requisição separada e envia o pedido final uma única vez. Fechar a página,
navegar para outra área ou reiniciar o contêiner `app` não cancela nem duplica
a operação. O banner global e a página **Atualizações** recuperam o estado do
PostgreSQL. Falha ou sucesso permanecem visíveis até o proprietário usar
**Dispensar status**.

O reconciliador lê o volume `update_exchange` a cada dez segundos. Se uma etapa
ultrapassar o limite esperado sem novo estado, a interface sinaliza possível
travamento sem iniciar retry, rollback ou nova atualização automaticamente.
Confirme o estado dos serviços e preserve o snapshot antes de qualquer ação
manual.

As tags v1.0.4 e v1.0.5 não possuem release, Compose ou manifesto de atualização
e não são destinos suportados. A v1.0.4 publicou imagens isoladas; a v1.0.5 foi
bloqueada antes da publicação. Instalações existentes devem atualizar
diretamente para v1.0.13. Não use as imagens isoladas da v1.0.4 nem tente
reconstruir seus artefatos.

## Mudanças de dados e sandbox na v1.0.3

A atualização cria as tabelas de eventos e artefatos de coleta durante as
migrations normais. Antes de atualizar, confirme um snapshot completo
criptografado e espaço livre no volume `netkeep_storage`, que passa a guardar
somente os traces já cifrados e ainda dentro da retenção de 24 horas.

O `init` instala de forma idempotente e atômica o hook gerenciado do reporter
nas configurações de produção e sandbox, inclusive em instalações existentes.
Entradas de hooks não relacionadas são preservadas. Após a atualização,
confirme que `init` e `database-init` terminaram com código zero e que app,
worker, scheduler, Oxidized e sandbox estão saudáveis.

O Git usado pelo sandbox deixa de ser persistente e passa para
`/run/netkeep-diagnostics` em `tmpfs`. O volume legado `sandbox_git` permanece
declarado, não é montado e não é removido automaticamente. Não execute
`docker volume rm` durante a atualização; remova um volume legado apenas em uma
janela posterior, depois de confirmar que não contém nenhum dado necessário.

Depois do primeiro ciclo, valide a limpeza sem expor conteúdo de traces:

```bash
docker compose exec app php artisan netkeep:prune-collection-diagnostics
docker compose ps
```

Uma reversão para versão anterior deve usar o snapshot e a política assinada da
release; não tente desfazer migrations manualmente em produção.

### Modelos Oxidized na v1.0.13

O motor mantém a base Oxidized 0.37.0, com correções de modelos fixadas no
commit `76e630b70e04901a48eda3bf14a7773d94d7a482`. Equipamentos e backups
existentes dispensam migração. A normalização pode gerar uma primeira revisão
quando dados transitórios forem removidos. Modelos personalizados continuam
sobrescrevendo o modelo nativo de mesmo nome.

O NetKeep continua aceitando equipamentos por SSH e Telnet. Os modelos HTTP
Cisco FTD e PAN-OS API estão disponíveis e testados no motor, mas a coleta por
HTTP ainda depende de integração no fluxo de equipamentos do NetKeep. O VSOL
usa SSH. Esta atualização de modelos não habilita HTTP na interface.

No motor Oxidized, PAN-OS API passa a exportar a configuração aplicada. A
variável de modelo `panos_api_candidate: true` preserva a exportação candidata;
ela não é um novo campo no editor de equipamentos do NetKeep. O FTD cria e
remove seu arquivo de exportação no equipamento; use um nome dedicado.
